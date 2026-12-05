import type { PaymentStatus } from "@/lib/payments/webhook";

/**
 * Server-side statusverificatie bij Stripe wanneer de webhook (nog) niet binnen is.
 *
 * De webhook blijft de normale route. Komt hij laat of niet, dan bleef de klant
 * na een redirectbetaling op "wordt verwerkt" staan, ook na een mislukte poging.
 * De statusroute vraagt daarom, zolang de databasestatus niet definitief is, de
 * PaymentIntent op bij Stripe met de geheime sleutel en voert een gewijzigde
 * status door via DEZELFDE RPC als de webhook (`process_stripe_payment_event`):
 * idempotent, `paid` blijft terminaal en een betaling telt alleen als het
 * ontvangen bedrag exact gelijk is aan het verschuldigde bedrag.
 *
 * Bron van waarheid is uitsluitend de PaymentIntent die server-side aan de
 * boeking gekoppeld is. Clientgegevens en Stripe's `redirect_status` spelen
 * hier geen rol.
 */

/** Databasestatussen waarbij Stripe nog iets kan hebben veranderd. */
export const RECONCILABLE_STATUSES = new Set(["pending", "processing", "failed"]);

/** Het deel van een Stripe PaymentIntent dat de verificatie nodig heeft. */
export type IntentSnapshot = {
  id: string;
  status: string;
  amount_received?: number | null;
  currency?: string | null;
  last_payment_error?: unknown;
};

/**
 * Stripe-status → betaalstatus. `requires_payment_method` telt alleen als
 * mislukt wanneer Stripe er een betaalfout bij meldt; zonder fout is er nog geen
 * poging gedaan. `requires_action`/`requires_confirmation` wijzigen niets.
 */
export function mapIntentToStatus(intent: IntentSnapshot): PaymentStatus | null {
  switch (intent.status) {
    case "succeeded":
      return "paid";
    case "processing":
      return "processing";
    case "canceled":
      return "canceled";
    case "requires_payment_method":
      return intent.last_payment_error ? "failed" : null;
    default:
      return null;
  }
}

export type ReconcileDeps = {
  retrieveIntent: (paymentIntentId: string) => Promise<IntentSnapshot>;
  processEvent: (args: {
    eventId: string;
    eventType: string;
    paymentIntentId: string;
    newStatus: PaymentStatus;
    amountReceivedCents: number | null;
    currency: string | null;
  }) => Promise<string>;
  now?: () => number;
};

export type ReconcileOutcome =
  | { reconciled: false; reason: "not_reconcilable" | "no_change" | "stripe_error" | "rpc_error" }
  | { reconciled: true; outcome: string; status: PaymentStatus };

/**
 * Vergelijkt de databasestatus met Stripe en voert een verschil door via de RPC.
 * Gooit nooit: bij een Stripe- of RPC-fout blijft de bestaande status staan.
 */
export async function reconcilePayment(
  row: { payment_status: string; stripe_payment_intent_id: string | null },
  deps: ReconcileDeps,
): Promise<ReconcileOutcome> {
  const pi = row.stripe_payment_intent_id;
  if (!pi || !RECONCILABLE_STATUSES.has(row.payment_status)) return { reconciled: false, reason: "not_reconcilable" };

  let intent: IntentSnapshot;
  try {
    intent = await deps.retrieveIntent(pi);
  } catch {
    return { reconciled: false, reason: "stripe_error" };
  }
  // Alleen de PaymentIntent die server-side aan deze boeking hangt telt.
  if (intent.id !== pi) return { reconciled: false, reason: "stripe_error" };

  const status = mapIntentToStatus(intent);
  if (!status || status === row.payment_status) return { reconciled: false, reason: "no_change" };

  try {
    const outcome = await deps.processEvent({
      // Eigen namespace naast Stripe's evt_-id's; uniek per waarneming zodat een
      // latere echte overgang niet als duplicaat wordt weggegooid.
      eventId: `reconcile:${pi}:${status}:${(deps.now ?? Date.now)()}`,
      eventType: `reconcile.${intent.status}`,
      paymentIntentId: pi,
      newStatus: status,
      amountReceivedCents: typeof intent.amount_received === "number" ? intent.amount_received : null,
      currency: intent.currency ?? null,
    });
    return { reconciled: true, outcome, status };
  } catch {
    return { reconciled: false, reason: "rpc_error" };
  }
}
