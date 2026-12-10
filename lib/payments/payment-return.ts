import type { ConfirmationDetails } from "@/lib/bookings/confirmation-details";
import { screenBookingStatus } from "@/lib/bookings/customer-status-copy";
import { parseBookingIdParam } from "@/lib/payments/status";
import type { PaymentRide } from "@/lib/payments/payment-flow";

/**
 * Terugkeer na een betaalmethode met redirect (iDEAL, Bancontact e.d.).
 *
 * `stripe.confirmPayment({ redirect: "if_required" })` blijft bij kaarten in de
 * pagina, maar stuurt de klant bij een redirectmethode naar de bank en daarna naar
 * `return_url`. Daarbij gaat alle React-state verloren. Vóór deze module keerde de
 * klant terug op een leeg boekformulier: geen statuscontrole, geen bevestiging en
 * een reële kans op een tweede boeking voor dezelfde rit.
 *
 * Herstel:
 *  1. `return_url` draagt het interne boekings-id (`?betaling=<uuid>`). Dat is
 *     dezelfde capability die `/api/payments/status` al gebruikt en die alleen
 *     niet-PII statusvelden prijsgeeft. Zo werkt hervatten ook als de bank-app de
 *     terugkeer in een ander browservenster opent.
 *  2. Vlak vóór `confirmPayment` gaat de rit (voor de bevestigingsweergave) naar
 *     sessionStorage, net als de handoff (lib/booking-handoff.ts): geen adressen in
 *     de URL. Bij lezen wordt alles opnieuw gevalideerd; het moet bij hetzelfde
 *     boekings-id horen en is na `RETURN_TTL_MS` verlopen.
 *  3. De autoriteit blijft de webhook-gezette serverstatus. Stripe's
 *     `redirect_status` in de URL is alleen een hint en wordt nooit gebruikt om
 *     "betaald" te tonen.
 */

export const RETURN_PARAM = "betaling";
export const RETURN_STORAGE_KEY = "t4xi:payment-return:v1";
export const RETURN_VERSION = 1;
/** Ruim genoeg voor een bankapp met 2FA, kort genoeg om niet te blijven hangen. */
export const RETURN_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60 * 1000;
/**
 * Door Stripe toegevoegde parameters die uit de adresbalk en geschiedenis gaan.
 * `redirect_status` blijft bewust staan: niet geheim, en nodig om ook na herladen
 * een oude 'failed' niet als eindoordeel te tonen (zie shouldWaitDespiteFailed).
 */
export const STRIPE_RETURN_PARAMS = ["payment_intent", "payment_intent_client_secret"] as const;

export type PaymentReturnRecord = {
  bookingId: string;
  ride: PaymentRide;
  confirmation: ConfirmationDetails;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Opts = { storage?: StorageLike | null; now?: number };

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** `return_url` voor confirmPayment: huidige pagina + het boekings-id, verder niets. */
export function buildReturnUrl(origin: string, pathname: string, bookingId: string): string {
  return `${origin}${pathname}?${RETURN_PARAM}=${encodeURIComponent(bookingId)}`;
}

/** Leest `?betaling=` als geldig boekings-id (UUID), anders null. */
export function parseReturnBookingId(raw: string | null | undefined): string | null {
  return parseBookingIdParam(raw ?? null);
}

/** Hint uit Stripe's terugkeer; nooit autoriteit. */
export function parseRedirectStatus(raw: string | null | undefined): "succeeded" | "processing" | "failed" | null {
  return raw === "succeeded" || raw === "processing" || raw === "failed" ? raw : null;
}

/**
 * Een 'failed' in de serverstatus kan nog van een EERDERE poging op deze boeking
 * zijn (link_booking_payment zet alleen 'unpaid' om naar 'pending'). Meldt Stripe
 * bij deze terugkeer 'succeeded' of 'processing', dan wacht de klant op de
 * webhook in plaats van een voorbarig "mislukt" te zien; na de pollimiet volgt
 * de neutrale verwerkingsmelding. Deze hint kan een betaling NOOIT als geslaagd
 * aanmerken: dat blijft uitsluitend `paid` uit de server.
 */
export function shouldWaitDespiteFailed(hint: "succeeded" | "processing" | "failed" | null): boolean {
  return hint === "succeeded" || hint === "processing";
}

/** Verwijdert de client secret en het PaymentIntent-id uit de URL; `betaling` en `redirect_status` blijven. */
export function stripStripeReturnParams(href: string): string | null {
  try {
    const url = new URL(href);
    let changed = false;
    for (const key of STRIPE_RETURN_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

export function savePaymentReturn(record: PaymentReturnRecord, opts: Opts = {}): void {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  if (!storage) return;
  try {
    storage.setItem(
      RETURN_STORAGE_KEY,
      JSON.stringify({ v: RETURN_VERSION, savedAt: opts.now ?? Date.now(), ...record }),
    );
  } catch {
    // opslag geweigerd: terugkeer toont dan de compacte status zonder ritdetails
  }
}

export function clearPaymentReturn(opts: Opts = {}): void {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  try {
    storage?.removeItem(RETURN_STORAGE_KEY);
  } catch {
    // niets te doen
  }
}

const str = (v: unknown, max = 300): string | null =>
  typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;

function readRide(raw: unknown, bookingId: string): PaymentRide | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const pickup = str(r.pickup);
  const dropoff = str(r.dropoff);
  const passengers = typeof r.passengers === "number" && Number.isInteger(r.passengers) && r.passengers >= 1 && r.passengers <= 8 ? r.passengers : null;
  const locale = r.locale === "en" ? "en" : r.locale === "nl" ? "nl" : null;
  if (!pickup || !dropoff || passengers === null || !locale || typeof r.returnTrip !== "boolean") return null;
  if (r.bookingId !== bookingId) return null;
  return { pickup, dropoff, returnTrip: r.returnTrip, passengers, locale, bookingId };
}

function readConfirmation(raw: unknown): ConfirmationDetails | null {
  if (typeof raw !== "object" || raw === null) return null;
  const c = raw as Record<string, unknown>;
  const fields = ["bookingRef", "date", "time", "pickup", "dropoff", "returnDate", "returnTime", "flightNumber", "returnFlightNumber", "email"] as const;
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = str(c[f]);
    if (v === null) return null;
    out[f] = v;
  }
  if (!out.bookingRef || typeof c.returnTrip !== "boolean") return null;
  const passengers = typeof c.passengers === "number" && Number.isInteger(c.passengers) && c.passengers >= 1 ? c.passengers : null;
  if (passengers === null) return null;
  return {
    bookingRef: out.bookingRef,
    bookingStatus: screenBookingStatus(c.bookingStatus),
    date: out.date,
    time: out.time,
    pickup: out.pickup,
    dropoff: out.dropoff,
    returnTrip: c.returnTrip,
    returnDate: out.returnDate,
    returnTime: out.returnTime,
    passengers,
    flightNumber: out.flightNumber,
    returnFlightNumber: out.returnFlightNumber,
    email: out.email,
  };
}

/**
 * De opgeslagen rit voor precies dit boekings-id, of null (afwezig, verlopen,
 * andere versie, ander id, onleesbaar of ongeldig). Gooit nooit.
 */
export function loadPaymentReturn(bookingId: string, opts: Opts = {}): PaymentReturnRecord | null {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  if (!storage) return null;
  try {
    const raw = storage.getItem(RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    if (p.v !== RETURN_VERSION || p.bookingId !== bookingId) return null;
    const now = opts.now ?? Date.now();
    if (typeof p.savedAt !== "number" || p.savedAt > now + MAX_CLOCK_SKEW_MS || now - p.savedAt > RETURN_TTL_MS) return null;
    const ride = readRide(p.ride, bookingId);
    const confirmation = readConfirmation(p.confirmation);
    if (!ride || !confirmation) return null;
    return { bookingId, ride, confirmation };
  } catch {
    return null;
  }
}
