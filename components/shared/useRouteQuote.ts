"use client";

import { useEffect, useState } from "react";
import type { AddressSuggestion } from "@/components/shared/AddressAutocomplete";
import { formatEuro } from "@/lib/format/currency";
import { parsePriceBreakdown, type PublicPriceBreakdown } from "@/lib/pricing/public-price-breakdown";
import { priceKindFor } from "@/lib/analytics";
import { funnelKey, reportQuoteRequested, reportQuoteResult, type QuoteOutcome } from "@/lib/analytics-funnel";
import { parseQuoteDuration, type BookingProduct, type QuoteDurationSummary } from "@/lib/booking/duration";

/**
 * DE gedeelde live-quote-flow: AddressAutocomplete → deze hook →
 * /api/pricing/quote (de autoritatieve Pricing Engine). Homepagehero en
 * boekingsformulier gebruiken exact dezelfde keten; er bestaat géén
 * client-side prijslogica.
 *
 * De luchthavencontext komt UITSLUITEND uit de engine — ook op de
 * "offerte op aanvraag"-tak — zodat het vluchtnummerveld overal op dezelfde
 * serverwaarheid reageert (Sprint 11.1).
 */

// ── Funnelmeting (meetplan Fase 6, herzien 2026-11-22) ─────────────────────
// De hook meldt quote_requested zodra een aanvraag na de debounce echt start
// (een geannuleerde debounce of Strict-Mode-herhaling telt dus niet). Het
// resultaat meldt de hook NIET zelf: de pagina roept reportQuoteVisible(quote)
// aan op het moment dat de prijs of de offerte-op-aanvraag zichtbaar is. De
// koppeling quote → ritsleutel staat in een WeakMap en verlaat de browser nooit.
type QuoteFunnelMeta = { rideKey: string; outcome: QuoteOutcome };
const quoteFunnelMeta = new WeakMap<object, QuoteFunnelMeta>();

/** Meld het resultaat van deze quote (eenmalig per rit per pagina) als het zichtbaar is. */
export function reportQuoteVisible(quote: Quote): void {
  if (quote.status !== "ready" && quote.status !== "onrequest") return;
  const meta = quoteFunnelMeta.get(quote);
  if (meta) reportQuoteResult(meta.rideKey, meta.outcome);
}

export type Airport = { isTransfer: boolean; direction: "arrival" | "departure" | null };
export type QuoteErrorReason = "rate_limited" | "unavailable";

export type Quote =
  | { status: "idle" | "loading"; airport?: Airport }
  | { status: "error"; reason: QuoteErrorReason; retryAfterSec?: number; airport?: Airport }
  | { status: "onrequest"; airport: Airport }
  | {
      status: "ready";
      amount: string;
      price: number;
      returnApplied: boolean;
      airport: Airport;
      /** Backend-bevestigde afstand (km) — 0 als de engine er geen levert. */
      distanceKm: number;
      /** Backend-bevestigde geschatte reistijd (min) — 0 als onbekend. */
      estimatedDurationMin: number;
      /**
       * Quote-lock identifier van de opgeslagen prijs-snapshot. Wordt bij het
       * bevestigen meegestuurd zodat de boeking exact dit gelockte bedrag gebruikt.
       * Een `ready` quote bestaat uitsluitend met een backend-bevestigde lock.
       */
      quoteId: string;
      /**
       * F-30 (optioneel, additief): de serverprijsopbouw in cent, ongewijzigd
       * doorgegeven uit `priceBreakdown`. Afwezig als de server hem niet (geldig)
       * levert; alleen voor weergave — `price` blijft het bindende bedrag.
       */
      breakdown?: PublicPriceBreakdown;
      /** Alleen bij een duurproduct: wat de prijs dekt (duur, extra uur). */
      durationProduct?: QuoteDurationSummary;
    };

/** Houd een echte offerte-op-aanvraag gescheiden van transport/serverfouten. */
export function classifyQuoteFailure(
  httpStatus: number,
  available: unknown,
): "onrequest" | QuoteErrorReason {
  if (httpStatus === 429) return "rate_limited";
  if (httpStatus === 404 && available === false) return "onrequest";
  return "unavailable";
}

/**
 * De exacte JSON-body die de hook naar /api/pricing/quote stuurt — puur, zodat
 * tests kunnen vastleggen wat een aanroeper (routezoeker, /boeken) verstuurt.
 * Retourdatum/-tijd gaan alleen mee bij een retour met beide velden gevuld.
 */
export function buildQuoteRequestBody(
  pickup: string,
  dropoff: string,
  o: {
    returnTrip: boolean;
    passengers: number;
    date: string;
    time: string;
    luggage: string;
    returnDate: string;
    returnTime: string;
    product?: BookingProduct | null;
  }
) {
  return {
    ...(o.product ? { product: o.product } : {}),
    pickup,
    dropoff,
    returnTrip: o.returnTrip,
    passengers: o.passengers,
    date: o.date,
    time: o.time,
    luggageCategory: o.luggage,
    ...(o.returnTrip && o.returnDate && o.returnTime
      ? { returnDate: o.returnDate, returnTime: o.returnTime }
      : {}),
  };
}

type ReadyQuote = Extract<Quote, { status: "ready" }>;

/**
 * Pure mapping van een geslaagde /api/pricing/quote-respons naar de `ready`-quote
 * (exact de bestaande velden; F-30 voegt alleen `breakdown` toe als de server een
 * geldige `priceBreakdown` meestuurt). Aanroeper controleert `available`/`quoteId`.
 */
export function readyQuoteFromResponse(data: Record<string, unknown> & { quoteId: string }): ReadyQuote {
  const breakdown = parsePriceBreakdown(data.priceBreakdown);
  return {
    status: "ready",
    amount: formatEuro(Number(data.price)),
    price: Number(data.price),
    returnApplied: Boolean(data.returnApplied),
    distanceKm: Number(data.distanceKm) || 0,
    estimatedDurationMin: Number(data.estimatedDurationMin) || 0,
    quoteId: data.quoteId,
    airport: {
      isTransfer: Boolean(data.isAirportTransfer),
      direction: (data.flightDirection as Airport["direction"] | undefined) ?? null,
    },
    ...(breakdown ? { breakdown } : {}),
    ...(parseQuoteDuration(data.durationProduct) ? { durationProduct: parseQuoteDuration(data.durationProduct) } : {}),
  };
}

export function useRouteQuote(
  pickup: AddressSuggestion | null,
  dropoff: AddressSuggestion | null,
  opts?: {
    returnTrip?: boolean;
    passengers?: number;
    date?: string;
    time?: string;
    returnDate?: string;
    returnTime?: string;
    /**
     * 2026-08-19 (hotfix): bewust gekozen bagagecategorie (zelfde catalogus als
     * /api/bookings, lib/pricing/luggage.ts — "geen-bagage" is een geldige,
     * expliciete keuze). Wordt als 'luggageCategory' meegestuurd naar
     * /api/pricing/quote, dat een prijs zonder geldige bagagekeuze weigert
     * (server-side afdwinging naast de `ready`-gate hieronder).
     */
    luggage?: string;
    /**
     * 2026-08-19 (hotfix): datum, tijd en bagage zijn nu verplicht vóórdat
     * enige prijs getoond of quote-API-call gedaan wordt (adres-alleen mag
     * nooit meer een prijs opleveren). De aanroeper berekent `ready` uit
     * pickup+dropoff+date+time+bagagekeuze en geeft dat hier expliciet door.
     * Standaard `true` zodat bestaande aanroepers die dit (nog) niet doorgeven
     * ongewijzigd blijven werken — beide huidige aanroepers (hero,
     * boekingsformulier) geven dit nu wél expliciet door.
     */
    ready?: boolean;
    /**
     * Funnelmeting (2026-11-22): standaard meldt de hook quote_requested zodra
     * een aanvraag na de debounce start. De routezoeker telt pas bij een
     * geldige klik op "Bereken" en meldt daarom zelf; die zet dit op false.
     */
    reportFunnel?: boolean;
    /** Duurproduct (dagtocht/uurdienst); null of afwezig = gewone rit. */
    product?: BookingProduct | null;
  }
): Quote {
  const [quote, setQuote] = useState<Quote>({ status: "idle" });
  const returnTrip = opts?.returnTrip ?? false;
  const passengers = opts?.passengers ?? 1;
  // Optioneel gepland vertrek — de server rekent date+time om naar een UTC-instant
  // voor traffic-aware routing én het nachttarief. Leeg laten waar er geen datum/tijd
  // is (homepagehero). Retourtijd bepaalt het nachttarief van het retour-ritdeel.
  const date = opts?.date ?? "";
  const time = opts?.time ?? "";
  const returnDate = opts?.returnDate ?? "";
  const returnTime = opts?.returnTime ?? "";
  const luggage = opts?.luggage ?? "";
  const ready = opts?.ready ?? true;
  const reportFunnel = opts?.reportFunnel ?? true;
  const product = opts?.product ?? null;
  // Stabiele sleutel voor de effect-afhankelijkheid (object-identiteit wisselt per render).
  const productKey = product ? `${product.type}|${product.mode ?? ""}|${product.hours}` : "";

  useEffect(() => {
    // 2026-08-19 (hotfix): zonder `ready` (datum/tijd/bagage nog niet compleet)
    // wordt er NOOIT gefetcht, ook niet als pickup+dropoff al bekend zijn —
    // dit is de kern van "geen prijs/quote-call vóór datum, tijd en bagage".
    if (!pickup || !dropoff || !ready) {
      setQuote({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setQuote({ status: "loading" });
    const timer = setTimeout(async () => {
      try {
        const requestBody = JSON.stringify(
          buildQuoteRequestBody(pickup.label, dropoff.label, {
            returnTrip,
            passengers,
            date,
            time,
            luggage,
            returnDate,
            returnTime,
            product,
          })
        );
        const rideKey = funnelKey(requestBody);
        if (reportFunnel) reportQuoteRequested(rideKey);
        const res = await fetch("/api/pricing/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestBody,
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.available && typeof data.quoteId === "string" && data.quoteId.length > 0) {
          const readyQuote = readyQuoteFromResponse(data);
          quoteFunnelMeta.set(readyQuote, {
            rideKey,
            outcome: {
              onRequest: false,
              airport: Boolean(data.isAirportTransfer),
              returnTrip,
              priceKind: priceKindFor(data.source, false),
              night: Number(data.nightSurcharge) > 0,
            },
          });
          setQuote(readyQuote);
        } else {
          const failure = classifyQuoteFailure(res.status, data.available);
          if (failure !== "onrequest") {
            const retryAfter = Number(res.headers.get("retry-after"));
            setQuote({
              status: "error",
              reason: failure,
              ...(failure === "rate_limited" && Number.isFinite(retryAfter) && retryAfter > 0
                ? { retryAfterSec: retryAfter }
                : {}),
            });
            return;
          }
          // Ook zonder vaste prijs geeft de API de luchthavencontext mee.
          const onRequest: Quote = {
            status: "onrequest",
            airport: {
              isTransfer: Boolean(data.isAirportTransfer),
              direction: data.flightDirection ?? null,
            },
          };
          quoteFunnelMeta.set(onRequest, {
            rideKey,
            outcome: { onRequest: true, airport: Boolean(data.isAirportTransfer), returnTrip, priceKind: "op_aanvraag" },
          });
          setQuote(onRequest);
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setQuote({ status: "error", reason: "unavailable" });
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `product` volgt uit `productKey`; het object zelf wisselt per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup, dropoff, ready, returnTrip, passengers, date, time, luggage, returnDate, returnTime, reportFunnel, productKey]);

  return quote;
}
