import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Google Ads-conversie naast GA4 purchase (05-12-2026). De config leest
 * NEXT_PUBLIC_* bij het importeren, dus de omgeving staat vóór de dynamische
 * import (in productie lijnt Next.js deze waarden bij de build in).
 */
process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST123";
process.env.NEXT_PUBLIC_GOOGLE_ADS_ID = "AW-123456789";
process.env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL = "AbC-dEf_123";

const funnel = import("./analytics-funnel");

type Call = unknown[];
const CONV = { id: "t4x-0123456789abcdef0123456789abcdef", valueCents: 12350, currency: "EUR" };

async function run(consent: { statistics: boolean; marketing: boolean }, storage = new Map<string, string>()) {
  const { reportConfirmedPayment, resetFunnelForTests } = await funnel;
  resetFunnelForTests();
  const calls: Call[] = [];
  const w = {
    __t4xiStatisticsConsent: consent.statistics,
    __t4xiMarketingConsent: consent.marketing,
    location: { pathname: "/boeken", href: "https://www.t4xi.nl/boeken?betaling=0f8fad5b-d9cb-469f-a165-70867728950e&redirect_status=succeeded" },
    sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) },
    gtag: (...args: unknown[]) => void calls.push(args),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: w });
  try {
    reportConfirmedPayment(CONV);
    reportConfirmedPayment(CONV);
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
  return calls;
}

test("statistiek + marketing: één GA4 purchase en één Ads-conversie, zelfde transaction_id", async () => {
  const calls = await run({ statistics: true, marketing: true });
  assert.equal(calls.length, 2);
  const [ga, ads] = calls as [[string, string, Record<string, unknown>], [string, string, Record<string, unknown>]];
  assert.deepEqual([ga[0], ga[1]], ["event", "purchase"]);
  assert.equal(ga[2].send_to, "G-TEST123");
  assert.deepEqual([ads[0], ads[1]], ["event", "conversion"]);
  assert.deepEqual(ads[2], {
    send_to: "AW-123456789/AbC-dEf_123",
    value: 123.5,
    currency: "EUR",
    transaction_id: CONV.id,
    page_location: "https://www.t4xi.nl/boeken",
  });
  assert.doesNotMatch(JSON.stringify(calls), /0f8fad5b|betaling=/);
  assert.equal(ga[2].transaction_id, ads[2].transaction_id);
  assert.equal(ga[2].value, 123.5);
});

test("alleen statistiek: alleen GA4 purchase, geen Ads", async () => {
  const calls = await run({ statistics: true, marketing: false });
  assert.deepEqual(calls.map((c) => c[1]), ["purchase"]);
});

test("alleen marketing: alleen de Ads-conversie, geen GA4", async () => {
  const calls = await run({ statistics: false, marketing: true });
  assert.deepEqual(calls.map((c) => c[1]), ["conversion"]);
});

test("geen toestemming: niets", async () => {
  assert.equal((await run({ statistics: false, marketing: false })).length, 0);
});

test("later marketingtoestemming in dezelfde sessie: Ads alsnog één keer, GA4 niet opnieuw", async () => {
  const storage = new Map<string, string>();
  assert.deepEqual((await run({ statistics: true, marketing: false }, storage)).map((c) => c[1]), ["purchase"]);
  assert.deepEqual((await run({ statistics: true, marketing: true }, storage)).map((c) => c[1]), ["conversion"]);
});

test("Trackers: de Ads-config krijgt dezelfde opgeschoonde page_location en referrer", () => {
  const src = readFileSync("components/consent/Trackers.tsx", "utf8");
  assert.match(src, /window\.gtag\?\.\("config", googleAdsId, \{\s*page_location: analyticsSafeLocation\(window\.location\.href\),\s*\.\.\.analyticsSafeReferrer\(document\.referrer\),\s*\}\)/);
});

test("ConsentProvider zet de marketingvlag op dezelfde drie momenten als de statistiekvlag", () => {
  const src = readFileSync("components/consent/ConsentContext.tsx", "utf8");
  assert.match(src, /__t4xiMarketingConsent = false;/);
  assert.match(src, /__t4xiMarketingConsent = stored\.marketing;/);
  assert.match(src, /__t4xiMarketingConsent = choice\.marketing;/);
});
