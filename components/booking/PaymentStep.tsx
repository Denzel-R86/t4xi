"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import type { Appearance, StripePaymentElementOptions } from "@stripe/stripe-js";
import { useTranslations } from "next-intl";
import Icon from "@/components/ui/Icon";
import BookingConfirmation from "@/components/booking/BookingConfirmation";
import type { ConfirmationDetails } from "@/lib/bookings/confirmation-details";
import { serverPaidProof, type ServerPaidProof } from "@/lib/payments/server-paid";
import { funnelKey, reportPaymentCompleted } from "@/lib/analytics-funnel";
import { getStripe } from "@/lib/payments/stripe-client";
import { buildReturnUrl, clearPaymentReturn, savePaymentReturn } from "@/lib/payments/payment-return";
import {
  buildCreateIntentBody,
  mapCreateIntentError,
  mapStripeError,
  paymentReducer,
  initialPaymentState,
  canSubmitPayment,
  isBusy,
  elementsLocale,
  formatAmount,
  mapServerStatus,
  POLL_INTERVAL_MS,
  POLL_MAX_MS,
  type PaymentRide,
  type PaymentErrorKey,
} from "@/lib/payments/payment-flow";

/**
 * Betaalstap met Stripe Payment Element (stap 7.3).
 *
 * Kleinste integratiepunt: verschijnt in BookingSection nadat een boeking met een
 * vaste prijs is aangemaakt. De prijsautoriteit blijft server-side — het bedrag
 * komt uit de create-intent-respons, niet uit clientdata.
 *
 * Na `confirmPayment` (stap 7.3) staat de UI op "pending" en pollt dan de
 * SERVER-status (stap 7.5) tot 'paid' → definitieve betaalbevestiging. De
 * client-side uitkomst en Stripe redirect-params zijn nooit autoriteit; alleen
 * de webhook-gezette server-status telt.
 */

const APPEARANCE: Appearance = {
  theme: "stripe",
  variables: {
    colorPrimary: "#28313B",
    colorText: "#1F2730",
    colorDanger: "#DC2626",
    borderRadius: "10px",
    fontFamily: "Inter, Arial, sans-serif",
    spacingUnit: "4px",
  },
};

const PE_OPTIONS: StripePaymentElementOptions = { layout: "tabs" };

export default function PaymentStep({
  ride,
  confirmation,
  onSummaryShown,
}: {
  ride: PaymentRide;
  /** De geaccepteerde rit voor de bevestigingsweergave (§8); alleen presentatie. */
  confirmation: ConfirmationDetails;
  /** Meldt dat het rit-overzicht (pending of betaald) staat; de ouder haalt dan zijn eigen melding weg. */
  onSummaryShown?: () => void;
}) {
  const t = useTranslations("betaling");
  const [state, dispatch] = useReducer(paymentReducer, initialPaymentState);
  // Eén Stripe-promise per component-instantie; loadStripe zelf is al gememoïseerd.
  // .catch voorkomt een unhandled rejection wanneer de key in dev ontbreekt.
  const stripePromise = useMemo(() => getStripe().catch(() => null), []);
  const startedRef = useRef(false);
  // Server-bewijs van betaling (§8-guard). Alleen gezet uit een `paid`-statusrespons;
  // zonder dit bewijs toont de weergave nooit "Betaling ontvangen" of "€X betaald".
  const [paidProof, setPaidProof] = useState<ServerPaidProof | null>(null);

  async function startIntent() {
    dispatch({ type: "createStart" });
    try {
      const res = await fetch("/api/payments/create-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCreateIntentBody(ride)),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.clientSecret === "string") {
        dispatch({
          type: "createSuccess",
          intent: {
            clientSecret: data.clientSecret,
            paymentIntentId: String(data.paymentIntentId ?? ""),
            amount: Number(data.amount),
            currency: String(data.currency ?? "eur"),
          },
        });
      } else {
        const key = mapCreateIntentError(res.status);
        dispatch({ type: "createError", kind: res.status === 503 ? "config" : "api", messageKey: key });
      }
    } catch {
      dispatch({ type: "createError", kind: "api", messageKey: "startFailed" });
    }
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void startIntent();
    // ride is stabiel voor deze boeking; bewust één keer starten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function retry() {
    startedRef.current = true;
    void startIntent();
  }

  // Reconciliation: zodra we in "pending" staan (na client-side confirmPayment),
  // pollen we de SERVER-status tot een eindtoestand of timeout. De client-side
  // uitkomst en redirect-params zijn nooit autoriteit — alleen deze server-status.
  useEffect(() => {
    if (state.status !== "pending") return;
    const started = Date.now();
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      if (!active) return;
      try {
        const res = await fetch(`/api/payments/status?bookingId=${encodeURIComponent(ride.bookingId)}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const mapped = mapServerStatus(String(data?.status ?? ""));
          if (mapped === "confirmed") {
            setPaidProof(serverPaidProof(data, state.intent));
            clearPaymentReturn();
            // Alleen na serverbevestiging, nooit op basis van de redirect.
            // Eén keer per boeking per browsersessie: polling, remount, herladen
            // of terugnavigeren meldt dezelfde betaling niet opnieuw. De
            // sleutel is een lokale hash van het boekings-id en gaat niet naar
            // GA4; bedrag afgerond op hele euro's.
            if (state.intent) {
              reportPaymentCompleted(funnelKey(`payment:${ride.bookingId}`), {
                value: Math.round(state.intent.amount / 100),
                currency: (state.intent.currency || "eur").toUpperCase(),
              });
            }
            return void dispatch({ type: "serverConfirmed" });
          }
          if (mapped === "failed") return void dispatch({ type: "serverFailed" });
          if (mapped === "canceled") {
            clearPaymentReturn();
            return void dispatch({ type: "serverCanceled" });
          }
        }
      } catch {
        // Netwerkfout tijdens polling: negeren en binnen de limiet opnieuw proberen.
      }
      if (Date.now() - started >= POLL_MAX_MS) return void dispatch({ type: "pollTimeout" });
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }

    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status]);

  // Alleen een melding naar boven; de state machine zelf blijft ongewijzigd.
  const summaryShown = state.status === "pending" || state.status === "confirmed";
  useEffect(() => {
    if (summaryShown) onSummaryShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryShown]);

  // ── render ───────────────────────────────────────────────────────────────
  // Server-gereconcilieerde eindtoestanden. ALLEEN 'confirmed' toont een
  // definitieve betaalclaim (payment ≠ transport confirmation).
  // §8: de kop volgt de bookingstatus (nooit "bevestigd" vóór een CONFIRMED-status).
  // Pending en confirmed renderen dezelfde weergave op dezelfde plek (geen hermount,
  // de JourneyLine reist één keer). Alleen `confirmed` geeft het server-bewijs mee;
  // pending krijgt `null` → pending-kop, geen bedrag, geen agenda.
  if (state.status === "confirmed" || state.status === "pending") {
    return (
      <BookingConfirmation
        details={confirmation}
        payment={state.status === "confirmed" ? paidProof : null}
        locale={ride.locale}
      />
    );
  }

  if (state.status === "failed") {
    return (
      <div className="rounded-2xl border border-line bg-card p-5">
        <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600" role="alert" aria-live="assertive">
          <Icon name="x" size={15} />
          <span><strong className="font-semibold">{t("failedKop")}</strong> — {t("failedBody")}</span>
        </div>
        <button
          type="button"
          onClick={() => dispatch({ type: "retryPayment" })}
          className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-white shadow-cta transition-colors hover:bg-accent-hover"
        >
          {t("opnieuw")}
        </button>
      </div>
    );
  }

  if (state.status === "canceled") {
    return (
      <div className="rounded-2xl border border-line bg-fog px-5 py-4 text-center text-sm text-secondary" role="status" aria-live="polite">
        <strong className="font-semibold text-ink">{t("canceledKop")}</strong>
        <p className="mt-1">{t("canceledBody")}</p>
      </div>
    );
  }

  if (state.status === "unconfirmed") {
    return (
      <div className="rounded-2xl border border-line bg-fog px-5 py-4 text-center text-sm text-secondary" role="status" aria-live="polite">
        {t("unconfirmedBody")}
      </div>
    );
  }
  if (state.status === "creatingIntent") {
    return (
      <div className="rounded-2xl border border-line bg-fog px-5 py-6 text-center text-sm text-secondary" role="status" aria-live="polite" aria-busy="true">
        {t("formulierLaden")}
      </div>
    );
  }

  // Fout zonder intent (create-intent mislukt) → melding + opnieuw proberen.
  if (!state.intent) {
    return (
      <div className="rounded-2xl border border-line bg-card p-5">
        <ErrorBanner t={t} messageKey={state.error?.messageKey ?? "startFailed"} />
        <button
          type="button"
          onClick={retry}
          className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-white/60 text-sm font-medium text-ink transition-colors hover:bg-white"
        >
          {t("opnieuw")}
        </button>
      </div>
    );
  }

  const amountLabel = formatAmount(state.intent.amount, state.intent.currency, ride.locale);

  return (
    <section className="rounded-2xl border border-line bg-card p-5" aria-labelledby="betaling-kop">
      <h3 id="betaling-kop" className="mb-3 font-display text-base font-semibold text-ink">
        {t("kop")}
      </h3>
      {/* Overzicht — presentatie van het autoritatieve serverbedrag (geen prijsautoriteit). */}
      <dl className="mb-4 grid gap-1.5 text-sm">
        <Row label={t("route")} value={`${ride.pickup} → ${ride.dropoff}`} />
        <Row label={t("ritType")} value={ride.returnTrip ? t("retour") : t("enkeleRit")} />
        <Row label={t("passagiers")} value={String(ride.passengers)} />
        <div className="mt-1 flex items-baseline justify-between border-t border-line pt-2">
          <dt className="text-xs uppercase tracking-wide text-stone">{t("teBetalen")}</dt>
          <dd className="font-display text-xl font-bold text-accent">{amountLabel}</dd>
        </div>
      </dl>

      <Elements
        stripe={stripePromise}
        options={{ clientSecret: state.intent.clientSecret, appearance: APPEARANCE, locale: elementsLocale(ride.locale) }}
      >
        <PayForm
          t={t}
          busy={isBusy(state)}
          canSubmit={canSubmitPayment(state)}
          stripeError={state.error?.kind === "stripe" ? state.error.messageKey : null}
          onConfirmStart={() => dispatch({ type: "confirmStart" })}
          onConfirmError={(key) => dispatch({ type: "confirmError", messageKey: key })}
          onRequiresAction={() => dispatch({ type: "requiresAction" })}
          onPending={() => dispatch({ type: "confirmPending" })}
          bookingId={ride.bookingId}
          /* Vlak vóór een mogelijke redirect naar de bank: de rit voor de
             bevestiging na terugkeer (lib/payments/payment-return.ts). */
          onBeforeConfirm={() => savePaymentReturn({ bookingId: ride.bookingId, ride, confirmation })}
        />
      </Elements>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-secondary">{label}</dt>
      <dd className="truncate text-right font-medium text-ink">{value}</dd>
    </div>
  );
}

function ErrorBanner({ t, messageKey }: { t: (k: string) => string; messageKey: PaymentErrorKey }) {
  return (
    <p className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600" role="alert" aria-live="assertive">
      <Icon name="phone" size={15} />
      {t(messageKey)}
    </p>
  );
}

/**
 * Betaalformulier binnen <Elements>. Gebruikt uitsluitend het Stripe-hosted
 * PaymentElement; er worden nooit losse kaartvelden gebouwd of gelezen.
 */
function PayForm({
  t,
  busy,
  canSubmit,
  stripeError,
  onConfirmStart,
  onConfirmError,
  onRequiresAction,
  onPending,
  bookingId,
  onBeforeConfirm,
}: {
  t: (k: string) => string;
  busy: boolean;
  canSubmit: boolean;
  stripeError: PaymentErrorKey | null;
  onConfirmStart: () => void;
  onConfirmError: (key: PaymentErrorKey) => void;
  onRequiresAction: () => void;
  onPending: () => void;
  bookingId: string;
  onBeforeConfirm: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || busy || !canSubmit) return; // dubbelklik/dubbel-submit
    onConfirmStart();
    onBeforeConfirm();

    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      // Redirectmethoden (iDEAL e.d.) keren terug met het boekings-id, zodat
      // /boeken de serverstatus kan hervatten in plaats van een leeg formulier.
      confirmParams: { return_url: buildReturnUrl(window.location.origin, window.location.pathname, bookingId) },
      // Card-betalingen blijven in-page; alleen methoden die dit vereisen redirecten.
      redirect: "if_required",
    });

    if (error) {
      onConfirmError(mapStripeError(error.type));
      return;
    }
    if (paymentIntent?.status === "requires_action") {
      onRequiresAction();
      return;
    }
    // succeeded | processing | requires_capture, of teruggekeerd zonder fout:
    // neutrale "in behandeling"-status. GEEN definitieve bevestiging (stap 7.4).
    onPending();
  }

  return (
    <form onSubmit={handlePay} noValidate>
      <PaymentElement options={PE_OPTIONS} />

      {stripeError && (
        <p className="mt-3 text-sm text-red-600" role="alert" aria-live="assertive">
          {t(stripeError)} {t("opnieuwZin")}
        </p>
      )}

      {busy && (
        <p className="mt-3 text-center text-sm text-secondary" role="status" aria-live="polite">
          {t("verwerkt")}
        </p>
      )}

      <button
        type="submit"
        disabled={!stripe || !elements || !canSubmit || busy}
        aria-busy={busy}
        className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-md bg-accent px-8 font-display text-base font-medium text-white shadow-cta transition-all hover:-translate-y-0.5 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:translate-y-0"
      >
        <Icon name="lock" size={17} />
        {busy ? t("bezig") : t("betaalKnop")}
      </button>

      <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[12px] text-secondary">
        <Icon name="shield-check" size={13} className="text-accent" />
        {t("beveiligd")}
      </p>
    </form>
  );
}
