import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DURATION_RATES_ENV,
  quoteDurationProduct,
  readDurationRates,
  type DurationQuoteInput,
  type DurationRates,
} from "./duration-product";

// ALLE tarieven hieronder zijn synthetisch en rond gekozen; het zijn GEEN
// T4XI-parameters. De echte waarden staan uitsluitend server-only in de env.
const RATES: DurationRates = {
  perWorkedHourCents: 6_000, // 100 cent per minuut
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

const base = {
  approach: { km: 30, min: 30 },
  returnToBase: { km: 30, min: 30 },
  passengers: 2,
  vatRate: 0,
} as const;

function dayTrip(extra: Partial<DurationQuoteInput>): DurationQuoteInput {
  return {
    ...base,
    type: "day_trip",
    hours: 4,
    outbound: { km: 100, min: 60 },
    destinationToBase: { km: 120, min: 90 },
    ...extra,
  } as DurationQuoteInput;
}

test("dagtocht, chauffeur blijft: verblijf, klantdiensttijd en gewerkte tijd zijn gescheiden", () => {
  const q = quoteDurationProduct(dayTrip({ mode: "driver_stays" }), RATES);
  assert.ok(q.available);
  assert.equal(q.stayHours, 4);
  assert.equal(q.customerServiceHours, 6); // 1 + 4 + 1
  assert.equal(q.workedHours, 7); // + aanrit 0,5 + lege terugweg 0,5
  assert.equal(q.totalKm, 260); // 30 + 100 + 100 + 30
  assert.deepEqual(q.legs.map((l) => l.kind), ["approach", "buffer", "outbound", "stay", "inbound", "return_to_base"]);
  // 260 km × 10 + 7 u × 6.000 + 1.000 = 45.600
  assert.equal(q.priceCents, 45_600);
  assert.equal(q.extraHourPriceCents, 6_000);
});

test("dagtocht, brengen en ophalen: kiest automatisch de goedkoopste tussenvorm", () => {
  // Kort verblijf: heen en weer naar de standplaats (2 × 90 min) past niet → wachten.
  const kort = quoteDurationProduct(dayTrip({ mode: "drop_and_pick", hours: 2 }), RATES);
  assert.ok(kort.available);
  assert.equal(kort.betweenLegs, "wait");
  // Lang verblijf: terug naar de standplaats is goedkoper dan 8 uur wachten.
  const lang = quoteDurationProduct(dayTrip({ mode: "drop_and_pick", hours: 8 }), RATES);
  assert.ok(lang.available);
  assert.equal(lang.betweenLegs, "reposition");
  assert.equal(lang.legs.filter((l) => l.kind === "reposition").length, 2);
  // Klantdiensttijd blijft heen + verblijf + terug, ongeacht wat de chauffeur doet.
  assert.equal(lang.customerServiceHours, 10);
});

test("een toekomstige aansluitende rit telt nooit mee: lege ritdelen zijn altijd in de prijs", () => {
  const q = quoteDurationProduct(dayTrip({ mode: "driver_stays" }), RATES);
  assert.ok(q.available);
  const unpaid = q.legs.filter((l) => !l.paid).map((l) => l.kind);
  assert.deepEqual(unpaid, ["approach", "buffer", "return_to_base"]);
});

test("uurproduct: minimum dienstduur per producttype en dezelfde prijsregel", () => {
  const bruiloft = quoteDurationProduct({ ...base, type: "wedding", hours: 2 }, RATES);
  assert.ok(bruiloft.available);
  assert.equal(bruiloft.minimumHours, 4);
  assert.equal(bruiloft.customerServiceHours, 4); // opgehoogd naar minimum
  const uur = quoteDurationProduct({ ...base, type: "hourly", hours: 5 }, RATES);
  assert.ok(uur.available);
  assert.equal(uur.workedHours, 6); // 0,5 + 5 + 0,5
  assert.equal(uur.totalKm, 160); // 30 + 5 × 20 + 30
  // Extra uur bij een uurdienst: gebonden tijd + 20 km × 10 cent.
  assert.equal(uur.extraHourPriceCents, 6_200);
});

test("risico, marge, btw en betaalkosten zitten in de noemer; prijs wordt naar boven afgerond", () => {
  const rates = { ...RATES, riskShare: 0.05, marginShare: 0.1, paymentPct: 0.01, paymentFixedCents: 25 };
  const q = quoteDurationProduct({ ...base, type: "hourly", hours: 3, vatRate: 9 }, rates);
  assert.ok(q.available);
  // kosten: km (30+60+30)×10 = 1.200 + 4 u × 6.000 = 24.000 + 1.000 = 26.200 (+25 vast)
  const denom = 1 - 0.05 - 0.1 - 0.01 * 1.09;
  assert.equal(q.priceExVatCents, Math.ceil(26_225 / denom));
  assert.equal(q.priceCents % 100, 0);
  assert.ok(q.priceCents >= q.priceExVatCents * 1.09);
});

test("grenzen: capaciteit, te lange dag, ontbrekende configuratie en ongeldige invoer", () => {
  assert.deepEqual(quoteDurationProduct(dayTrip({ passengers: 5 }), RATES), { available: false, reason: "capacity_exceeded" });
  assert.deepEqual(
    quoteDurationProduct(dayTrip({ mode: "driver_stays", hours: 10 }), RATES),
    { available: false, reason: "too_long" }
  );
  assert.deepEqual(quoteDurationProduct(dayTrip({}), null), { available: false, reason: "not_configured" });
  assert.deepEqual(quoteDurationProduct(dayTrip({ hours: 0 }), RATES), { available: false, reason: "invalid_input" });
  assert.deepEqual(quoteDurationProduct(dayTrip({ outbound: undefined }), RATES), { available: false, reason: "invalid_input" });
});

test("configuratie: server-only, ontbrekend of ongeldig betekent uit", () => {
  assert.doesNotMatch(DURATION_RATES_ENV, /^NEXT_PUBLIC_/);
  assert.equal(readDurationRates({}), null);
  assert.equal(readDurationRates({ [DURATION_RATES_ENV]: "{kapot" }), null);
  assert.equal(readDurationRates({ [DURATION_RATES_ENV]: JSON.stringify({ ...RATES, riskShare: 0.6, marginShare: 0.5 }) }), null);
  assert.deepEqual(readDurationRates({ [DURATION_RATES_ENV]: JSON.stringify(RATES) }), RATES);
});

test("de module bevat geen hardgecodeerde tarieven of margenormen", () => {
  const src = readFileSync("lib/pricing/duration-product.ts", "utf8");
  assert.doesNotMatch(src, /\b0[.,]\d+\b/);
  assert.doesNotMatch(src, /perWorkedHourCents:\s*\d/);
});

test("buffer per opdracht telt als gewerkte, onbetaalde tijd; parkeren alleen bij wachten", () => {
  const rates = { ...RATES, bufferMinutesPerJob: 30, stayParkingPerHourCents: 500 };
  const blijft = quoteDurationProduct(dayTrip({ mode: "driver_stays" }), rates);
  assert.ok(blijft.available);
  assert.equal(blijft.workedHours, 7.5); // 7 + 0,5 buffer
  // 260 km × 10 + 7,5 u × 6.000 + 1.000 + 4 u × 500 parkeren = 50.600
  assert.equal(blijft.priceCents, 50_600);
  assert.equal(blijft.costs.parkingAndPassThroughCents, 2_000);
  // Extra uur verblijf: gebonden tijd + parkeren.
  assert.equal(blijft.extraHourPriceCents, 6_500);
  // Uurdienst: geen parkeerpost (de chauffeur rijdt).
  const uur = quoteDurationProduct({ ...base, type: "hourly", hours: 3 }, rates);
  assert.ok(uur.available);
  assert.equal(uur.costs.parkingAndPassThroughCents, 0);
});

test("brengen en ophalen geldt voor elk duurproduct en vraagt een bestemming", () => {
  const bruiloft = quoteDurationProduct(
    { ...base, type: "wedding", mode: "drop_and_pick", hours: 5, outbound: { km: 40, min: 40 }, destinationToBase: { km: 50, min: 45 } },
    RATES
  );
  assert.ok(bruiloft.available);
  assert.equal(bruiloft.mode, "drop_and_pick");
  assert.equal(bruiloft.minimumHours, 1); // verblijf, geen uurdienst-minimum
  assert.ok(bruiloft.betweenLegs === "wait" || bruiloft.betweenLegs === "reposition");
  assert.deepEqual(bruiloft.legs.filter((l) => l.paid).map((l) => l.kind), ["outbound", "inbound"]);
  assert.deepEqual(
    quoteDurationProduct({ ...base, type: "event", mode: "drop_and_pick", hours: 3 }, RATES),
    { available: false, reason: "invalid_input" }
  );
  // Chauffeur blijft bij een uurproduct = uurdienst (geen bestemming nodig).
  const event = quoteDurationProduct({ ...base, type: "event", mode: "driver_stays", hours: 3 }, RATES);
  assert.ok(event.available);
  assert.equal(event.mode, null);
});

test("kostenopbouw sluit exact op de klantprijs; afronding valt in de marge", () => {
  const rates = { ...RATES, riskShare: 0.03, marginShare: 0.1, paymentPct: 0.015, paymentFixedCents: 25, bufferMinutesPerJob: 15, stayParkingPerHourCents: 300 };
  for (const input of [dayTrip({ mode: "driver_stays", vatRate: 9 }), { ...base, type: "wedding" as const, hours: 4, vatRate: 9 }]) {
    const q = quoteDurationProduct(input, rates);
    assert.ok(q.available);
    const c = q.costs;
    const sum = c.vehicleCents + c.rewardCents + c.fixedCents + c.parkingAndPassThroughCents + c.riskCents + c.paymentCents + c.marginCents + c.vatCents;
    assert.ok(Math.abs(sum - q.priceCents) <= 4, `${sum} ≠ ${q.priceCents}`);
    // De marge haalt minimaal de norm (prijs is naar boven afgerond).
    assert.ok(c.marginCents >= (q.priceCents / 1.09) * 0.1 - 2, `marge ${c.marginCents}`);
  }
});

test("dagtocht met tweede bestemming, chauffeur blijft: tussenrit en terugrit vanaf daar tellen volledig mee", () => {
  const q = quoteDurationProduct(
    dayTrip({ mode: "driver_stays", intermediate: { km: 15, min: 25 }, inbound: { km: 110, min: 70 } }),
    RATES
  );
  assert.ok(q.available);
  assert.deepEqual(q.legs.map((l) => l.kind), ["approach", "buffer", "outbound", "stay", "intermediate", "inbound", "return_to_base"]);
  assert.ok(q.legs.find((l) => l.kind === "intermediate")?.paid, "tussenrit is betaalde rit met de klant");
  assert.equal(q.totalKm, 30 + 100 + 15 + 110 + 30);
  // klantdiensttijd: heen 60 + tussenrit 25 + terug 70 min + 4 u verblijf
  assert.equal(q.customerServiceHours, Math.round(((60 + 25 + 70) / 60 + 4) * 100) / 100);
  const without = quoteDurationProduct(dayTrip({ mode: "driver_stays" }), RATES);
  assert.ok(without.available);
  // 285 km × 10 + (30+60+240+25+70+30) min × 100 + 1.000 = 49.350 → 49.400
  assert.equal(q.priceCents, 49_400);
  assert.ok(q.priceCents > without.priceCents, "de tussenrit maakt de prijs nooit lager");
});

test("dagtocht met tweede bestemming, brengen en ophalen: lege verplaatsing naar de tweede bestemming telt mee", () => {
  const q = quoteDurationProduct(
    dayTrip({
      mode: "drop_and_pick",
      hours: 2,
      intermediate: { km: 15, min: 25 },
      inbound: { km: 110, min: 70 },
      secondDestinationToBase: { km: 125, min: 95 },
    }),
    RATES
  );
  assert.ok(q.available);
  assert.equal(q.betweenLegs, "wait");
  const mid = q.legs.find((l) => l.kind === "intermediate");
  assert.ok(mid && !mid.paid, "chauffeur rijdt leeg naar de ophaalplek");
  assert.equal(q.totalKm, 30 + 100 + 15 + 110 + 30);
});
