import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDurationProduct } from "@/lib/pricing/duration-request";
import { DURATION_RATES_ENV, type DurationRates } from "@/lib/pricing/duration-product";
import {
  quoteFingerprint,
  resolveQuoteWith,
  type OperationalBase,
  type PricingQuoteInput,
  type ResolveQuoteDeps,
} from "@/lib/pricing/service";
import { buildPriceSnapshot, checkSnapshotUsable, type StoredSnapshot } from "@/lib/pricing/snapshot";
import type { ApproachFeeConfig } from "@/lib/pricing/approach-fee";
import { readFileSync } from "node:fs";

// Volledige prijsketen voor een duurproduct met nep-afhankelijkheden.
// ALLE tarieven zijn synthetisch (geen T4XI-parameters).

const RATES: DurationRates = {
  perWorkedHourCents: 6_000,
  perKmCents: 10,
  fixedPerJobCents: 1_000,
  riskShare: 0,
  marginShare: 0,
  paymentPct: 0,
  paymentFixedCents: 0,
  serviceKmPerHour: 20,
  minServiceHours: { hourly: 3, wedding: 4, event: 3 },
  bufferMinutesPerJob: 0,
  stayParkingPerHourCents: 0,
};

const BASE: OperationalBase = {
  id: "base-almere",
  slug: "almere",
  label: "Almere",
  postcode: "1361BP",
  latitude: 52.34,
  longitude: 5.14,
};
const BASE_ADDRESS = "1361BP Almere";
const CONFIG: ApproachFeeConfig = {
  customerSharePct: 0.5,
  freeKm: 5,
  fullCoverageKm: 15,
  maxCustomerComponentCents: 2500,
  maxApproachKm: 40,
  perKmCents: 65,
  perMinCents: 110,
};

type Opts = { destinationGemeente?: string | null; calls?: string[] };

function deps(o: Opts = {}): ResolveQuoteDeps {
  const destinationGemeente = o.destinationGemeente === undefined ? "lisse" : o.destinationGemeente;
  return {
    findLocation: async () => null,
    findVehicleClass: async () => ({ id: "v", code: "executive-ev", max_passengers: 4, max_luggage: 3, active: true }),
    // Standplaats → ophaaladres 30 km/30 min; ophaaladres ↔ bestemming 40/45;
    // bestemming → standplaats 70/60; ophaaladres → standplaats 30/30.
    getRoute: async (origin: string, destination: string) => {
      o.calls?.push(`${origin} > ${destination}`);
      if (origin === BASE_ADDRESS) return { distanceKm: 30, durationMin: 30 };
      if (destination === BASE_ADDRESS && origin.includes("Keukenhof")) return { distanceKm: 70, durationMin: 60 };
      if (destination === BASE_ADDRESS) return { distanceKm: 30, durationMin: 30 };
      return { distanceKm: 40, durationMin: 45 };
    },
    loadApproachFeeConfig: async () => CONFIG,
    loadOperationalBases: async () => new Map([[BASE.slug, BASE]]),
    loadServiceAreaBaseSlugs: async () => new Map([["amsterdam", "almere"], ["lisse", "almere"]]),
    lookupOfficialGemeente: async (raw: string) =>
      raw.includes("Brussel") ? null : raw.includes("Keukenhof") ? destinationGemeente : "amsterdam",
  } as unknown as ResolveQuoteDeps;
}

async function withRates<T>(rates: DurationRates | null, run: () => Promise<T>): Promise<T> {
  const prev = process.env[DURATION_RATES_ENV];
  if (rates) process.env[DURATION_RATES_ENV] = JSON.stringify(rates);
  else delete process.env[DURATION_RATES_ENV];
  try {
    return await run();
  } finally {
    if (prev === undefined) delete process.env[DURATION_RATES_ENV];
    else process.env[DURATION_RATES_ENV] = prev;
  }
}

const DAY_TRIP: PricingQuoteInput = {
  pickup: "Damrak 1, Amsterdam",
  dropoff: "Keukenhof, Lisse",
  passengers: 2,
  departureAt: "2027-04-15T07:00:00.000Z",
  product: { type: "day_trip", mode: "driver_stays", hours: 3 },
};

test("dagtocht, chauffeur blijft: alle ritdelen uit de routing, prijs uit de duurregel", async () => {
  const calls: string[] = [];
  const r = await withRates(RATES, () => resolveQuoteWith(DAY_TRIP, deps({ calls })));
  assert.ok(r.available);
  assert.equal(r.source, "duration_product");
  // aanrit 30 + heen 40 + terug 40 + lege terugweg 30 = 140 km;
  // gewerkt 30 + 45 + 180 + 45 + 30 min = 5,5 u → 140×10 + 5,5×6.000 + 1.000 = 35.400
  // excl. btw; × 1,09 = 38.586 → naar boven op hele euro's: 38.600.
  assert.equal(r.priceCents, 38_600);
  assert.equal(r.vatRate, 9);
  assert.equal(r.durationProduct?.stayHours, 3);
  assert.equal(r.durationProduct?.customerServiceHours, 4.5);
  assert.equal(r.pickupApproach, null, "geen aparte aanrijcomponent: zit in de duurprijs");
  assert.equal(r.rideOnlySinglePriceCents, 0, "geen nachttoeslag op een duurproduct");
  assert.ok(calls.includes("Damrak 1, Amsterdam > 1361BP Almere"), "lege terugweg naar de standplaats");
});

test("dagtocht, brengen en ophalen: bestemming → standplaats wordt gerouteerd", async () => {
  const calls: string[] = [];
  const r = await withRates(RATES, () =>
    resolveQuoteWith({ ...DAY_TRIP, product: { type: "day_trip", mode: "drop_and_pick", hours: 6 } }, deps({ calls }))
  );
  assert.ok(r.available);
  assert.equal(r.durationProduct?.betweenLegs, "reposition");
  assert.ok(calls.includes("Keukenhof, Lisse > 1361BP Almere"));
});

test("bestemming buiten Nederland: geen prijs, geen terugval op Nederlandse btw", async () => {
  const r = await withRates(RATES, () => resolveQuoteWith(DAY_TRIP, deps({ destinationGemeente: null })));
  assert.equal(r.available, false);
  assert.equal(!r.available && r.reason, "duration_outside_nl");
});

test("zonder tariefconfiguratie: geen prijs (fail-closed)", async () => {
  const r = await withRates(null, () => resolveQuoteWith(DAY_TRIP, deps()));
  assert.equal(!r.available && r.reason, "duration_not_configured");
});

test("booking-tak zonder snapshot (routing uit): een duurproduct krijgt nooit een bindende prijs", async () => {
  const r = await withRates(RATES, () => resolveQuoteWith({ ...DAY_TRIP, allowDistanceTariff: false }, deps()));
  assert.equal(r.available, false);
});

test("uurdienst onder het minimum wordt opgehoogd; de vingerafdruk bevat de geleverde duur", async () => {
  const input: PricingQuoteInput = { ...DAY_TRIP, dropoff: "Damrak 1, Amsterdam", product: { type: "wedding", hours: 2 } };
  const r = await withRates(RATES, () => resolveQuoteWith(input, deps()));
  assert.ok(r.available);
  assert.equal(r.durationProduct?.hours, 4);
  assert.equal(r.fingerprint, quoteFingerprint({ ...input, product: { type: "wedding", hours: 4 } }));
});

test("quote-lock: een gewijzigde duur of vorm kan de snapshot niet binden", async () => {
  const r = await withRates(RATES, () => resolveQuoteWith(DAY_TRIP, deps()));
  assert.ok(r.available);
  const snap = buildPriceSnapshot(r, { quoteId: "q-1", now: new Date("2027-04-01T10:00:00Z") })!;
  assert.equal(snap.pricingSource, "dynamic");
  assert.equal(snap.routeSnapshot.product?.type, "day_trip");
  const stored: StoredSnapshot = { ...snap };
  const now = new Date("2027-04-01T10:05:00Z");
  const same = quoteFingerprint(DAY_TRIP);
  assert.deepEqual(checkSnapshotUsable(stored, { now, expectedFingerprint: same }), { ok: true });
  for (const product of [
    { type: "day_trip" as const, mode: "driver_stays" as const, hours: 2 },
    { type: "day_trip" as const, mode: "drop_and_pick" as const, hours: 3 },
  ]) {
    const other = quoteFingerprint({ ...DAY_TRIP, product });
    assert.deepEqual(checkSnapshotUsable(stored, { now, expectedFingerprint: other }), {
      ok: false,
      reason: "fingerprint_mismatch",
    });
  }
  // Zonder product (gewone rit) is de vingerafdruk ongewijzigd t.o.v. vóór deze wijziging.
  assert.equal(quoteFingerprint({ pickup: "A", dropoff: "B" }), "a|b|executive-ev|enkel||");
});

test("validatie van het product-veld is dezelfde voor quote en boeking", () => {
  assert.deepEqual(parseDurationProduct(undefined), { ok: true, product: null });
  assert.deepEqual(parseDurationProduct({ type: "hourly", hours: 3.5 }), { ok: true, product: { type: "hourly", hours: 3.5 } });
  // Vorm geldt voor elk product; "chauffeur blijft" bij een uurproduct = de uurdienst zelf.
  assert.deepEqual(parseDurationProduct({ type: "hourly", hours: 3, mode: "driver_stays" }), { ok: true, product: { type: "hourly", hours: 3 } });
  assert.deepEqual(parseDurationProduct({ type: "wedding", hours: 5, mode: "drop_and_pick" }), {
    ok: true,
    product: { type: "wedding", mode: "drop_and_pick", hours: 5 },
  });
  for (const bad of [
    { type: "boat", hours: 3 },
    { type: "hourly", hours: 0 },
    { type: "hourly", hours: 13 },
    { type: "hourly", hours: 2.25 },
    { type: "day_trip", hours: 3 },
    { type: "hourly", hours: 3, mode: "x" },
    "dagtocht",
  ]) {
    assert.equal(parseDurationProduct(bad).ok, false, JSON.stringify(bad));
  }
  for (const file of ["app/api/pricing/quote/route.ts", "app/api/bookings/route.ts"]) {
    assert.match(readFileSync(file, "utf8"), /parseDurationProduct\(/, file);
  }
  assert.match(readFileSync("app/api/bookings/route.ts", "utf8"), /quoteFingerprint\(\{[\s\S]*?product,\s*\}\)/);
});

test("catalogus: Keukenhof-bedrag via de engine; zonder engineprijs geen bedrag", async () => {
  const { loadCatalogPrices } = await import("@/lib/dagtochten-prices");
  const prices = await loadCatalogPrices(new Date("2027-03-01T10:00:00Z"), async (input) => {
    assert.equal(input.product?.type, "day_trip");
    return { available: true, priceCents: 44_900, durationProduct: { extraHourPriceCents: 5_900 } } as never;
  });
  assert.deepEqual(prices.keukenhof, { priceCents: 44_900, extraHourPriceCents: 5_900, stayHours: 3 });
  const none = await loadCatalogPrices(new Date("2027-03-01T10:00:00Z"), async () => ({ available: false }) as never);
  assert.equal(none.keukenhof, null);
});

test("events op /producten: bruiloft en event via de engine met minimale duur", async () => {
  const { loadEventPrices } = await import("@/lib/producten/event-prices");
  const seen: string[] = [];
  const p = await loadEventPrices(new Date("2027-03-01T10:00:00Z"), async (input) => {
    seen.push(`${input.product?.type}:${input.product?.hours}`);
    return { available: true, priceCents: 31_900, durationProduct: { extraHourPriceCents: 7_100, hours: input.product!.hours } } as never;
  });
  assert.deepEqual(seen.sort(), ["event:3", "wedding:4"]);
  assert.equal(p.wedding?.hours, 4);
});

test("bruiloft, brengen en ophalen: bestemming gerouteerd en in Nederland; zonder bestemming geen prijs", async () => {
  const calls: string[] = [];
  const wedding: PricingQuoteInput = { ...DAY_TRIP, product: { type: "wedding", mode: "drop_and_pick", hours: 5 } };
  const r = await withRates(RATES, () => resolveQuoteWith(wedding, deps({ calls })));
  assert.ok(r.available);
  assert.equal(r.durationProduct?.mode, "drop_and_pick");
  assert.equal(r.durationProduct?.hours, 5);
  assert.ok(calls.includes("Keukenhof, Lisse > 1361BP Almere"));
  const abroad = await withRates(RATES, () => resolveQuoteWith(wedding, deps({ destinationGemeente: null })));
  assert.equal(!abroad.available && abroad.reason, "duration_outside_nl");
  const noDestination = await withRates(RATES, () =>
    resolveQuoteWith({ ...wedding, dropoff: wedding.pickup }, deps())
  );
  assert.equal(noDestination.available, false);
  // Vingerafdruk onderscheidt de vorm.
  assert.notEqual(
    quoteFingerprint(wedding),
    quoteFingerprint({ ...wedding, product: { type: "wedding", hours: 5 } })
  );
});

test("Delft & Den Haag: alle ritdelen met de tweede bestemming worden gerouteerd en geprijsd", async () => {
  const calls: string[] = [];
  const viaTrip: PricingQuoteInput = { ...DAY_TRIP, product: { type: "day_trip", mode: "driver_stays", hours: 3, via: "Keukenhof Plein, Den Haag" } };
  const r = await withRates(RATES, () => resolveQuoteWith(viaTrip, deps({ calls })));
  const plain = await withRates(RATES, () => resolveQuoteWith(DAY_TRIP, deps()));
  assert.ok(r.available && plain.available);
  assert.ok(calls.includes("Keukenhof, Lisse > Keukenhof Plein, Den Haag"), "tussenrit gerouteerd");
  assert.ok(calls.includes("Keukenhof Plein, Den Haag > Damrak 1, Amsterdam"), "terugrit vanaf de tweede bestemming");
  assert.equal(r.durationProduct?.via, "Keukenhof Plein, Den Haag");
  assert.ok(r.priceCents > plain.priceCents, "tussenrit telt mee");
  assert.notEqual(r.fingerprint, plain.fingerprint, "tweede bestemming hoort bij de vingerafdruk");
  assert.equal(plain.fingerprint.includes("via:"), false, "bestaande vingerafdrukken ongewijzigd");
});

test("tweede bestemming alleen bij een dagtocht en alleen in Nederland", async () => {
  assert.equal(parseDurationProduct({ type: "hourly", hours: 3, via: "Den Haag" }).ok, false);
  const p = parseDurationProduct({ type: "day_trip", mode: "driver_stays", hours: 4, via: "  Plein, Den Haag " });
  assert.ok(p.ok && p.product?.via === "Plein, Den Haag");
  const abroad = await withRates(RATES, () =>
    resolveQuoteWith(
      { ...DAY_TRIP, product: { type: "day_trip", mode: "driver_stays", hours: 3, via: "Grote Markt, Brussel" } },
      deps()
    )
  );
  assert.equal(abroad.available, false, "tweede bestemming buiten Nederland: geen prijs");
});
