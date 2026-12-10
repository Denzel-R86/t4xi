"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Icon from "@/components/ui/Icon";
import BookingConfirmation from "@/components/booking/BookingConfirmation";
import PaymentStep from "@/components/booking/PaymentStep";
import { Link } from "@/i18n/navigation";
import { funnelKey, reportPaymentCompleted } from "@/lib/analytics-funnel";
import { mapServerStatus, POLL_INTERVAL_MS, POLL_MAX_MS } from "@/lib/payments/payment-flow";
import {
  clearPaymentReturn,
  loadPaymentReturn,
  parseRedirectStatus,
  shouldWaitDespiteFailed,
  stripStripeReturnParams,
  type PaymentReturnRecord,
} from "@/lib/payments/payment-return";
import { serverPaidProof, type ServerPaidProof } from "@/lib/payments/server-paid";
import type { Locale } from "@/lib/dagtochten";

type ReturnState =
  | { status: "checking" }
  | { status: "confirmed"; proof: ServerPaidProof | null }
  | { status: "failed" | "canceled" | "unconfirmed" | "notFound" };

/**
 * /boeken?betaling=<boekings-id>: de klant keert terug van een betaalmethode met
 * redirect (iDEAL e.d.). Hervat de server-reconciliation van PaymentStep: alleen
 * de webhook-gezette serverstatus telt, nooit de status die Stripe in de URL meegeeft.
 *
 * Met de opgeslagen rit (zelfde tabblad) toont dit dezelfde bevestiging als na
 * een kaartbetaling, en bij een mislukte betaling direct een nieuwe poging op
 * dezelfde boeking. Zonder (ander venster, verlopen) een compacte status zonder
 * ritdetails. Nooit een leeg boekformulier, dus geen tweede boeking.
 */
export default function PaymentReturn({ bookingId, locale }: { bookingId: string; locale: Locale }) {
  const t = useTranslations("betaling");
  // Storage bestaat alleen in de browser: na hydratatie lezen (geen mismatch met de server-render).
  const [record, setRecord] = useState<PaymentReturnRecord | null>(null);
  const [state, setState] = useState<ReturnState>({ status: "checking" });
  const [retrying, setRetrying] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  // Stripe's terugkeerstatus, alleen gelezen om een ÓUDE 'failed' (van een eerdere
  // poging op deze boeking) niet als eindoordeel te tonen zolang de webhook van
  // de nieuwe poging nog onderweg is. Nooit gebruikt om "betaald" te tonen.
  const redirectHint = useRef<ReturnType<typeof parseRedirectStatus>>(null);

  // De client secret en het PaymentIntent-id horen niet in de adresbalk of
  // geschiedenis; `betaling` en `redirect_status` blijven, zodat herladen dezelfde
  // status en dezelfde hint oplevert.
  useEffect(() => {
    // Na terugkeer van de bank (vaak op een telefoon): de status direct in beeld.
    cardRef.current?.scrollIntoView({ block: "center" });
    cardRef.current?.focus({ preventScroll: true });
    redirectHint.current = parseRedirectStatus(new URL(window.location.href).searchParams.get("redirect_status"));
    const clean = stripStripeReturnParams(window.location.href);
    if (clean) window.history.replaceState(window.history.state, "", clean);
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setRecord(loadPaymentReturn(bookingId));
    });
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  useEffect(() => {
    const started = Date.now();
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      if (!active) return;
      try {
        const res = await fetch(`/api/payments/status?bookingId=${encodeURIComponent(bookingId)}`, { cache: "no-store" });
        if (res.status === 400 || res.status === 404) return void setState({ status: "notFound" });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const mapped = mapServerStatus(String(data?.status ?? ""));
          if (mapped === "confirmed") {
            clearPaymentReturn();
            const proof = serverPaidProof(data, null);
            // Zelfde sleutel als PaymentStep: een betaling telt één keer per
            // browsersessie, ook als hij in de pagina al gemeld was.
            if (proof?.amountCents) {
              reportPaymentCompleted(funnelKey(`payment:${bookingId}`), {
                value: Math.round(proof.amountCents / 100),
                currency: proof.currency.toUpperCase(),
              });
            }
            return void setState({ status: "confirmed", proof });
          }
          if (mapped === "failed" && !shouldWaitDespiteFailed(redirectHint.current)) return void setState({ status: "failed" });
          if (mapped === "canceled") {
            clearPaymentReturn();
            return void setState({ status: "canceled" });
          }
        }
      } catch {
        // Netwerkfout: binnen de limiet opnieuw proberen.
      }
      if (Date.now() - started >= POLL_MAX_MS) return void setState({ status: "unconfirmed" });
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }

    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bookingId]);

  let body: React.ReactNode;
  if (retrying && record) {
    // Nieuwe poging op DEZELFDE boeking: create-intent geeft via de stabiele
    // idempotency-key dezelfde PaymentIntent terug. Geen nieuwe boeking.
    body = <PaymentStep ride={record.ride} confirmation={record.confirmation} />;
  } else if (state.status === "confirmed" || state.status === "checking") {
    const proof = state.status === "confirmed" ? state.proof : null;
    body = record ? (
      <BookingConfirmation details={record.confirmation} payment={proof} locale={record.ride.locale} />
    ) : (
      <Notice tone={proof ? "ok" : "neutral"} busy={!proof}>
        {proof ? (
          <>
            <strong className="font-semibold text-ink">{t("terugBetaaldKop")}</strong>
            <span className="mt-1 block">{t("terugBetaaldBody")}</span>
          </>
        ) : (
          t("pending")
        )}
      </Notice>
    );
  } else if (state.status === "failed") {
    body = (
      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600" role="alert" aria-live="assertive">
          <Icon name="x" size={15} />
          <span><strong className="font-semibold">{t("failedKop")}</strong> — {record ? t("failedBody") : t("terugGeenDetails")}</span>
        </div>
        {record ? (
          <button
            type="button"
            onClick={() => setRetrying(true)}
            className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-white shadow-cta transition-colors hover:bg-accent-hover"
          >
            {t("opnieuw")}
          </button>
        ) : (
          <ContactLink label={t("terugContact")} />
        )}
      </div>
    );
  } else if (state.status === "canceled") {
    body = (
      <Notice tone="neutral">
        <strong className="font-semibold text-ink">{t("canceledKop")}</strong>
        <span className="mt-1 block">{t("canceledBody")}</span>
      </Notice>
    );
  } else if (state.status === "unconfirmed") {
    body = <Notice tone="neutral">{t("unconfirmedBody")}</Notice>;
  } else {
    body = (
      <Notice tone="neutral">
        <span className="block">{t("terugOnbekend")}</span>
        <ContactLink label={t("terugContact")} />
      </Notice>
    );
  }

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      className="relative scroll-mt-24 overflow-hidden rounded-[28px] border border-line bg-card p-6 shadow-hero-card focus:outline-none md:p-7"
      data-locale={locale}
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[5px] bg-gradient-to-r from-accent via-stone to-stone-subtle" />
      {body}
    </div>
  );
}

function Notice({ children, tone, busy = false }: { children: React.ReactNode; tone: "ok" | "neutral"; busy?: boolean }) {
  return (
    <div
      className={
        tone === "ok"
          ? "rounded-lg border border-green-600/30 bg-green-600/10 px-5 py-4 text-center text-sm text-green-700"
          : "rounded-2xl border border-line bg-fog px-5 py-4 text-center text-sm text-secondary"
      }
      role="status"
      aria-live="polite"
      aria-busy={busy || undefined}
    >
      {children}
    </div>
  );
}

function ContactLink({ label }: { label: string }) {
  return (
    <Link href="/contact" className="mt-2 flex min-h-11 items-center justify-center text-sm font-medium text-accent underline underline-offset-4">
      {label}
    </Link>
  );
}
