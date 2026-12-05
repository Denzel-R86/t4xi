import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildReturnUrl,
  clearPaymentReturn,
  loadPaymentReturn,
  parseRedirectStatus,
  parseReturnBookingId,
  shouldWaitDespiteFailed,
  RETURN_STORAGE_KEY,
  RETURN_TTL_MS,
  savePaymentReturn,
  stripStripeReturnParams,
  type PaymentReturnRecord,
} from "@/lib/payments/payment-return";

/**
 * P0 (05-12-2026): na een betaalmethode met redirect (iDEAL) keerde de klant terug
 * op een leeg boekformulier. Deze tests borgen het herstel: return_url met het
 * boekings-id, gevalideerde rit uit sessionStorage, en de bron-bedrading.
 */

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const NOW = 1_796_400_000_000;

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

const RECORD: PaymentReturnRecord = {
  bookingId: ID,
  ride: { pickup: "Almere Poort", dropoff: "Schiphol", returnTrip: false, passengers: 2, locale: "nl", bookingId: ID },
  confirmation: {
    bookingRef: "T4X-1234",
    bookingStatus: "quoted",
    date: "2026-12-20",
    time: "06:30",
    pickup: "Almere Poort",
    dropoff: "Schiphol",
    returnTrip: false,
    returnDate: "",
    returnTime: "",
    passengers: 2,
    flightNumber: "KL1001",
    returnFlightNumber: "",
    email: "klant@example.com",
  },
};

test("return_url: huidige pagina met alleen het boekings-id, geen ritgegevens", () => {
  const url = buildReturnUrl("https://www.t4xi.nl", "/boeken", ID);
  assert.equal(url, `https://www.t4xi.nl/boeken?betaling=${ID}`);
  assert.equal(buildReturnUrl("https://www.t4xi.nl", "/en/boeken", ID), `https://www.t4xi.nl/en/boeken?betaling=${ID}`);
  assert.doesNotMatch(url, /Almere|Schiphol|@|T4X-/);
});

test("?betaling= accepteert alleen een UUID", () => {
  assert.equal(parseReturnBookingId(ID), ID);
  assert.equal(parseReturnBookingId(ID.toUpperCase()), ID);
  for (const bad of [undefined, null, "", "T4X-1234", "1 OR 1=1", `${ID}x`, "pi_123"]) {
    assert.equal(parseReturnBookingId(bad as string | null | undefined), null);
  }
});

test("redirect_status is alleen een bekende hint", () => {
  assert.equal(parseRedirectStatus("succeeded"), "succeeded");
  assert.equal(parseRedirectStatus("failed"), "failed");
  assert.equal(parseRedirectStatus("paid"), null);
  assert.equal(parseRedirectStatus(null), null);
});

test("client secret en PaymentIntent-id gaan uit de URL; betaling en redirect_status blijven", () => {
  const href = `https://www.t4xi.nl/boeken?betaling=${ID}&payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_x&redirect_status=succeeded`;
  assert.equal(stripStripeReturnParams(href), `/boeken?betaling=${ID}&redirect_status=succeeded`);
  assert.equal(stripStripeReturnParams(`https://www.t4xi.nl/boeken?betaling=${ID}`), null);
  assert.equal(stripStripeReturnParams("geen url"), null);
});

test("opslaan en hervatten: zelfde boekings-id binnen de TTL", () => {
  const storage = memoryStorage();
  savePaymentReturn(RECORD, { storage, now: NOW });
  assert.deepEqual(loadPaymentReturn(ID, { storage, now: NOW + 5 * 60_000 }), RECORD);
  clearPaymentReturn({ storage });
  assert.equal(storage.raw.has(RETURN_STORAGE_KEY), false);
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW }), null);
});

test("hervatten weigert verlopen, toekomstige, andere boekingen en andere versies", () => {
  const storage = memoryStorage();
  savePaymentReturn(RECORD, { storage, now: NOW });
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW + RETURN_TTL_MS + 1 }), null);
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW - 10 * 60_000 }), null);
  assert.equal(loadPaymentReturn(OTHER, { storage, now: NOW }), null);
  const raw = JSON.parse(storage.raw.get(RETURN_STORAGE_KEY)!);
  storage.setItem(RETURN_STORAGE_KEY, JSON.stringify({ ...raw, v: 2 }));
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW }), null);
});

test("opslag is clientinvoer: gemanipuleerde of extra velden worden niet overgenomen", () => {
  const storage = memoryStorage();
  savePaymentReturn(RECORD, { storage, now: NOW });
  const raw = JSON.parse(storage.raw.get(RETURN_STORAGE_KEY)!);
  storage.setItem(RETURN_STORAGE_KEY, JSON.stringify({ ...raw, price: 1, ride: { ...raw.ride, price: 1 } }));
  const loaded = loadPaymentReturn(ID, { storage, now: NOW });
  assert.ok(loaded);
  assert.equal("price" in loaded, false);
  assert.equal("price" in loaded.ride, false);
  // rit van een andere boeking in hetzelfde record → weigeren
  storage.setItem(RETURN_STORAGE_KEY, JSON.stringify({ ...raw, ride: { ...raw.ride, bookingId: OTHER } }));
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW }), null);
  storage.setItem(RETURN_STORAGE_KEY, JSON.stringify({ ...raw, ride: { ...raw.ride, passengers: 0 } }));
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW }), null);
  storage.setItem(RETURN_STORAGE_KEY, "{niet-json");
  assert.equal(loadPaymentReturn(ID, { storage, now: NOW }), null);
});

test("geweigerde of ontbrekende opslag gooit nooit", () => {
  const throwing = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceeded");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.doesNotThrow(() => savePaymentReturn(RECORD, { storage: throwing }));
  assert.equal(loadPaymentReturn(ID, { storage: throwing }), null);
  assert.doesNotThrow(() => clearPaymentReturn({ storage: throwing }));
  assert.equal(loadPaymentReturn(ID, { storage: null }), null);
});

// ── Bronbedrading ──────────────────────────────────────────────────────────
const step = readFileSync("components/booking/PaymentStep.tsx", "utf8");
const ret = readFileSync("components/booking/PaymentReturn.tsx", "utf8");
const entry = readFileSync("components/booking/handoff/BookingEntry.tsx", "utf8");
const page = readFileSync("app/[locale]/boeken/page.tsx", "utf8");

test("PaymentStep: return_url draagt het boekings-id en de rit wordt vóór confirmPayment bewaard", () => {
  assert.match(step, /return_url: buildReturnUrl\(window\.location\.origin, window\.location\.pathname, bookingId\)/);
  assert.doesNotMatch(step, /return_url: `\$\{window\.location\.origin\}\$\{window\.location\.pathname\}`/);
  const save = step.indexOf("onBeforeConfirm();");
  const confirm = step.indexOf("stripe.confirmPayment(");
  assert.ok(save > 0 && confirm > save, "opslaan moet vóór confirmPayment gebeuren");
  assert.match(step, /savePaymentReturn\(\{ bookingId: ride\.bookingId, ride, confirmation \}\)/);
});

test("/boeken?betaling= toont de terugkeer in plaats van een leeg formulier", () => {
  assert.match(page, /paymentReturnId=\{parseReturnBookingId\(first\(query\?\.\[RETURN_PARAM\]\)\)\}/);
  assert.match(entry, /if \(paymentReturnId\) return <PaymentReturn /);
  const early = entry.indexOf("if (paymentReturnId)");
  assert.ok(early > 0 && early < entry.indexOf("<BookingSection"), "terugkeer gaat vóór het formulier");
});

test("een oude 'failed' wacht alleen op de webhook als Stripe succes of verwerking meldt", () => {
  assert.equal(shouldWaitDespiteFailed("succeeded"), true);
  assert.equal(shouldWaitDespiteFailed("processing"), true);
  assert.equal(shouldWaitDespiteFailed("failed"), false);
  assert.equal(shouldWaitDespiteFailed(null), false);
});

test("PaymentReturn: de redirect kan een betaling nooit als geslaagd aanmerken", () => {
  assert.match(ret, /fetch\(`\/api\/payments\/status\?bookingId=\$\{encodeURIComponent\(bookingId\)\}`/);
  // De hint wordt op precies één plek gebruikt: om een 'failed' niet als eindoordeel te nemen.
  assert.equal((ret.match(/redirectHint\.current/g) ?? []).length, 2);
  assert.match(ret, /if \(mapped === "failed" && !shouldWaitDespiteFailed\(redirectHint\.current\)\) return void setState\(\{ status: "failed" \}\);/);
  // "bevestigd" volgt uitsluitend uit mapped === "confirmed" (server 'paid')
  assert.equal((ret.match(/setState\(\{ status: "confirmed"/g) ?? []).length, 1);
  assert.match(ret, /if \(mapped === "confirmed"\) \{/);
  // "Betaling ontvangen" alleen met server-bewijs
  assert.match(ret, /\{proof \? \(\s*<>\s*<strong className="font-semibold text-ink">\{t\("terugBetaaldKop"\)\}/);
  assert.match(ret, /const proof = serverPaidProof\(data, null\);/);
  assert.match(ret, /payment=\{proof\}/);
});

test("PaymentReturn: een nieuwe poging gebruikt dezelfde boeking, geen nieuwe", () => {
  assert.match(ret, /<PaymentStep ride=\{record\.ride\} confirmation=\{record\.confirmation\} \/>/);
  assert.doesNotMatch(ret, /\/api\/bookings/);
});

test("PaymentReturn en PaymentStep melden dezelfde server-conversie", () => {
  assert.match(ret, /reportConfirmedPayment\(data\?\.conversion\);/);
  assert.match(step, /reportConfirmedPayment\(data\?\.conversion\);/);
  assert.doesNotMatch(ret + step, /reportPaymentCompleted|payment_completed/);
});

test("teksten voor de terugkeer bestaan in nl en en, zonder uitroeptekens", () => {
  const nl = JSON.parse(readFileSync("messages/nl.json", "utf8")).betaling;
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")).betaling;
  for (const key of ["terugBetaaldKop", "terugBetaaldBody", "terugGeenDetails", "terugOnbekend", "terugContact"]) {
    for (const m of [nl, en]) {
      assert.equal(typeof m[key], "string", key);
      assert.doesNotMatch(m[key], /!/);
    }
  }
});
