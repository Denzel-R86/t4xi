import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  MARGIN_SHADOW_ENV,
  computeMarginShadow,
  marginShadowForLog,
  readMarginShadowConfig,
  type MarginShadowConfig,
} from "./margin-shadow";
import { logQuote, type PricingQuoteInput, type PricingQuoteResult } from "./service";

// Rendementsbewaking in shadow. ALLE parameters in deze test zijn synthetisch en
// bewust rond gekozen; ze zijn GEEN T4XI-kostenparameters of margenormen. De
// echte waarden staan uitsluitend in de server-only omgevingsvariabele.

const SYNTHETIC: MarginShadowConfig = {
  overheadCents: 1_000,
  perKmCents: 10,
  perPassengerMinuteCents: 20,
  minMargin: 0.1,
  targetMargin: 0.3,
  scenario: "test",
};
const SYNTHETIC_ENV = { [MARGIN_SHADOW_ENV]: JSON.stringify(SYNTHETIC) };

test("rekent marge over omzet exclusief btw", () => {
  // 10.900 cent incl. 9% btw → 10.000 ex btw; kosten 1.000 + 10×100 + 20×50 = 3.000.
  const r = computeMarginShadow(
    { priceCents: 10_900, vatRate: 9, distanceKm: 100, estimatedDurationMin: 50, returnApplied: false },
    SYNTHETIC
  )!;
  assert.equal(r.revenueExVatCents, 10_000);
  assert.equal(r.costCents, 3_000);
  assert.equal(r.contributionCents, 7_000);
  assert.equal(r.margin, 0.7);
  assert.equal(r.basis, "own_execution");
  assert.equal(r.partner, "missing_purchase_profile");
});

test("vloer en doelprijs volgen uit kostprijs, margenorm en btw", () => {
  const r = computeMarginShadow(
    { priceCents: 10_900, vatRate: 9, distanceKm: 100, estimatedDurationMin: 50, returnApplied: false },
    SYNTHETIC
  )!;
  // vloer = 3.000 / 0,9 × 1,09 = 3.633,3… → 3.634; doel = 3.000 / 0,7 × 1,09 = 4.671,4… → 4.672
  assert.equal(r.floorPriceCents, 3_634);
  assert.equal(r.targetPriceCents, 4_672);
  assert.equal(r.belowFloor, false);
  assert.equal(r.belowTarget, false);
});

test("een retour telt twee ritdelen en een te lage prijs valt onder vloer en doel", () => {
  const r = computeMarginShadow(
    { priceCents: 5_000, vatRate: 9, distanceKm: 100, estimatedDurationMin: 50, returnApplied: true },
    SYNTHETIC
  )!;
  assert.equal(r.legs, 2);
  assert.equal(r.costCents, 6_000);
  assert.ok(r.contributionCents < 0);
  assert.equal(r.belowFloor, true);
  assert.equal(r.belowTarget, true);
});

test("onbruikbare invoer geeft null, nooit een exception", () => {
  for (const bad of [
    { priceCents: 0, vatRate: 9, distanceKm: 10, estimatedDurationMin: 10, returnApplied: false },
    { priceCents: Number.NaN, vatRate: 9, distanceKm: 10, estimatedDurationMin: 10, returnApplied: false },
    { priceCents: 1_000, vatRate: 9, distanceKm: -1, estimatedDurationMin: 10, returnApplied: false },
  ]) {
    assert.equal(computeMarginShadow(bad, SYNTHETIC), null);
  }
});

test("configuratie: ontbrekend, kapot of ongeldig betekent bewaking uit", () => {
  assert.equal(readMarginShadowConfig({}), null);
  assert.equal(readMarginShadowConfig({ [MARGIN_SHADOW_ENV]: "" }), null);
  assert.equal(readMarginShadowConfig({ [MARGIN_SHADOW_ENV]: "{niet-json" }), null);
  for (const broken of [
    { ...SYNTHETIC, overheadCents: -1 },
    { ...SYNTHETIC, perKmCents: "10" },
    { ...SYNTHETIC, minMargin: 0 },
    { ...SYNTHETIC, minMargin: 1 },
    { ...SYNTHETIC, targetMargin: 0.05 },
  ]) {
    assert.equal(readMarginShadowConfig({ [MARGIN_SHADOW_ENV]: JSON.stringify(broken) }), null, JSON.stringify(broken));
  }
  assert.deepEqual(readMarginShadowConfig(SYNTHETIC_ENV), SYNTHETIC);
});

test("marginShadowForLog vangt elke fout af", () => {
  assert.equal(marginShadowForLog(null, SYNTHETIC_ENV), null);
  assert.equal(
    marginShadowForLog({ priceCents: 1_000, vatRate: 9, distanceKm: 10, estimatedDurationMin: 10, returnApplied: false }, {}),
    null
  );
});

// ── Runtime: de werkelijke log-insert, en het klantresultaat blijft gelijk ────

function fakeLogger() {
  const inserts: Array<Record<string, unknown>> = [];
  const client = {
    from() {
      return {
        async insert(row: Record<string, unknown>) {
          inserts.push(row);
          return { error: null };
        },
      };
    },
  };
  return { client: client as never, inserts };
}

const INPUT: PricingQuoteInput = { pickup: "Almere", dropoff: "Schiphol" };
const RESULT = {
  available: true,
  source: "fixed_route_prices",
  price: 109,
  singlePrice: 109,
  returnPrice: null,
  returnApplied: false,
  priceCents: 10_900,
  singlePriceCents: 10_900,
  returnPriceCents: null,
  rideOnlySinglePriceCents: 10_900,
  currency: "EUR",
  vatRate: 9,
  distanceKm: 100,
  estimatedDurationMin: 50,
  vehicleClass: "executive-ev",
  route: { pickupSlug: "a", dropoffSlug: "b", label: null },
  isAirportTransfer: false,
  economicFloor: null,
} as unknown as PricingQuoteResult;

async function withEnv<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env[MARGIN_SHADOW_ENV];
  if (value === undefined) delete process.env[MARGIN_SHADOW_ENV];
  else process.env[MARGIN_SHADOW_ENV] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[MARGIN_SHADOW_ENV];
    else process.env[MARGIN_SHADOW_ENV] = previous;
  }
}

test("RUNTIME: met configuratie komt marginShadow uitsluitend in de log-insert", async () => {
  const before = JSON.stringify(RESULT);
  const logger = fakeLogger();
  await withEnv(SYNTHETIC_ENV[MARGIN_SHADOW_ENV], () => logQuote(INPUT, RESULT, null, null, null, logger.client));
  const breakdown = logger.inserts[0].price_breakdown as Record<string, unknown>;
  const shadow = breakdown.marginShadow as Record<string, unknown>;
  assert.equal(shadow.costCents, 3_000);
  assert.equal(shadow.belowFloor, false);
  // Het klantresultaat is niet aangeraakt.
  assert.equal(JSON.stringify(RESULT), before);
  assert.doesNotMatch(before, /marginShadow/);
});

test("RUNTIME: zonder configuratie verandert de log-insert niet", async () => {
  const logger = fakeLogger();
  await withEnv(undefined, () => logQuote(INPUT, RESULT, null, null, null, logger.client));
  // Vaste route zonder overige shadowdata: precies zoals vóór deze wijziging.
  assert.equal(logger.inserts[0].price_breakdown, null);
});

test("RUNTIME: een kapotte configuratie laat de log-insert gewoon doorgaan", async () => {
  const logger = fakeLogger();
  await withEnv("{kapot", () => logQuote(INPUT, RESULT, null, null, null, logger.client));
  assert.equal(logger.inserts.length, 1);
  assert.equal(logger.inserts[0].price_breakdown, null);
});

// ── Vertrouwelijkheid: de publieke repository mag de parameters niet lekken ───

test("de configuratie is server-only: geen NEXT_PUBLIC-prefix", () => {
  assert.doesNotMatch(MARGIN_SHADOW_ENV, /^NEXT_PUBLIC_/);
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|jsx?)$/.test(name) ? [path] : [];
  });
}

test("geen clientcomponent importeert de bewaking", () => {
  for (const file of [...sourceFiles("components"), ...sourceFiles("app")]) {
    const source = readFileSync(file, "utf8");
    if (!/^\s*["']use client["']/.test(source)) continue;
    assert.doesNotMatch(source, /margin-shadow/, `${file} is een clientcomponent en importeert margin-shadow`);
  }
});

test("de module bevat geen hardgecodeerde kostenparameters", () => {
  const source = readFileSync("lib/pricing/margin-shadow.ts", "utf8");
  // Geen getallen die als kostprijs of margenorm gelezen kunnen worden; alleen
  // de btw-rekenregel (100) en afrondingshulpen komen voor.
  assert.doesNotMatch(source, /\b0[.,]\d+\b/);
  assert.doesNotMatch(source, /overheadCents:\s*\d/);
});
