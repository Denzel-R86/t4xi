import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseBookingIdParam, shapeStatusResponse, type BookingStatusRow } from "@/lib/payments/status";
import { rateLimit, clientIp } from "@/lib/security/rate-limit";
import { conversionIdFor } from "@/lib/payments/conversion-id";
import { getStripeServer, isStripeConfigured } from "@/lib/payments/stripe";
import { reconcilePayment } from "@/lib/payments/reconcile";
import { trySendInvoice } from "@/lib/invoices/send-invoice";

/**
 * GET /api/payments/status?bookingId=<uuid>  (stap 7.5)
 *
 * Server-side betaalstatus voor client-reconciliation na confirmPayment. Leest
 * uitsluitend niet-PII statusvelden op basis van het interne booking_id (UUID,
 * capability). De client-side confirmPayment blijft geen autoriteit — alleen
 * deze server-status (gezet door de webhook) telt.
 *
 * Is de webhook nog niet binnen (status pending/processing/failed), dan verifieert
 * de route de gekoppelde PaymentIntent bij Stripe en voert een verschil door via
 * dezelfde RPC als de webhook (lib/payments/reconcile.ts).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Ruime limiet: de client pollt elke ~2,5s gedurende maximaal ~60s.
const RATE_MAX = 60;
const RATE_WINDOW_MS = 60_000;
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function json(status: number, payload: Record<string, unknown>, extra?: Record<string, string>) {
  return NextResponse.json(payload, {
    status,
    headers: { ...NO_STORE_HEADERS, ...extra },
  });
}

function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function GET(request: Request) {
  const ip = clientIp(request);
  const rl = rateLimit(`payment-status:${ip}`, RATE_MAX, RATE_WINDOW_MS);
  if (rl.limited) {
    return json(429, { error: "rate_limited" }, { "Retry-After": String(rl.retryAfterSec) });
  }

  const bookingId = parseBookingIdParam(new URL(request.url).searchParams.get("bookingId"));
  if (!bookingId) {
    return json(400, { error: "invalid_input" });
  }

  const supabase = serviceRoleClient();
  if (!supabase) {
    return json(503, { error: "unavailable" });
  }

  const COLUMNS = "payment_status, amount_due_cents, amount_paid_cents, payment_currency, paid_at, stripe_payment_intent_id";
  let { data: row, error } = await supabase.from("bookings").select(COLUMNS).eq("id", bookingId).maybeSingle();

  if (!error && row && isStripeConfigured()) {
    const result = await reconcilePayment(row as { payment_status: string; stripe_payment_intent_id: string | null }, {
      retrieveIntent: (id) => getStripeServer().paymentIntents.retrieve(id),
      processEvent: async (args) => {
        const { data, error: rpcError } = await supabase.rpc("process_stripe_payment_event", {
          p_event_id: args.eventId,
          p_event_type: args.eventType,
          p_payment_intent_id: args.paymentIntentId,
          p_new_status: args.newStatus,
          p_amount_received_cents: args.amountReceivedCents,
          p_currency: args.currency,
        });
        if (rpcError) throw new Error(rpcError.message);
        return typeof data === "string" ? data : "ok";
      },
    });
    if (result.reconciled) {
      console.info(`[payment-status] geverifieerd bij Stripe → ${result.outcome}`);
      if (result.outcome === "paid") {
        try {
          const invoice = await trySendInvoice(supabase, { paymentIntentId: (row as { stripe_payment_intent_id: string }).stripe_payment_intent_id });
          console.info(`[payment-status] invoice → ${invoice.status}`);
        } catch {
          console.error("[payment-status] invoice best-effort mislukt");
        }
      }
      ({ data: row, error } = await supabase.from("bookings").select(COLUMNS).eq("id", bookingId).maybeSingle());
    } else if (result.reason === "stripe_error" || result.reason === "rpc_error") {
      console.error(`[payment-status] verificatie overgeslagen: ${result.reason}`);
    }
  }

  if (error) {
    console.error(`[payment-status] lookup faalde: ${error.message}`);
    return json(500, { error: "server_error" });
  }
  if (!row) {
    // Onbekend/verkeerd UUID → generieke 404, geen data-lek.
    return json(404, { error: "not_found" });
  }

  return json(200, shapeStatusResponse(row as BookingStatusRow, conversionIdFor(bookingId)));
}
