import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { computeTax, type TaxInput } from "./compute";
import { TAX_CONFIG, type TaxConfig } from "./config";

const NL_ONLY: TaxInput = {
  netBeforePaymentCents: 30_000,
  legs: [{ country: "NL", fiscalKm: 74 }],
  passengerRouteKm: 74,
  customer: { kind: "b2c" },
  execution: "own",
  serviceDate: "2027-04-15",
  payment: { pct: 0.015, fixedCents: 25 },
};

const KEULEN: TaxInput = {
  ...NL_ONLY,
  netBeforePaymentCents: 80_000,
  // Amsterdam → Keulen v.v.: alleen km met klant aan boord; aanrit/leeg niet.
  legs: [
    { country: "NL", fiscalKm: 2 * 130 },
    { country: "DE", fiscalKm: 2 * 135 },
  ],
  passengerRouteKm: 530,
};

/** Testconfiguratie waarin DE fictief geverifieerd en vrijgegeven is. */
const DE_RELEASED: TaxConfig = {
  ...TAX_CONFIG,
  version: "test-de",
  rules: TAX_CONFIG.rules.map((r) =>
    r.country === "DE"
      ? { ...r, rateStatus: "verified", regime: { b2c: { regime: "oss", status: "verified" }, b2b: r.regime.b2b } }
      : r
  ),
  release: { ...TAX_CONFIG.release, DE: { own: { b2c: true, b2b: true } } },
};

test("NL eigen uitvoering: één klantprijs incl. 9% btw, betaalkosten in de noemer, exact sluitend", () => {
  const r = computeTax(NL_ONLY);
  assert.ok(r.ok);
  const expected = Math.ceil(((30_025 / (1 - 0.015 * 1.09)) * 1.09) / 100) * 100;
  assert.equal(r.grossCents, expected);
  assert.equal(r.grossCents % 100, 0);
  assert.equal(r.netCents + r.vatCents, r.grossCents);
  assert.deepEqual(r.lines.map((l) => [l.country, l.ratePct, l.regime]), [["NL", 9, "domestic"]]);
  // Netto dekt de invoer plus de bruto-afhankelijke betaalkosten.
  assert.ok(r.netCents - r.paymentFeeCents >= NL_ONLY.netBeforePaymentCents);
});

test("geen terugval op Nederlandse 9%: buitenlandse rit zonder verificatie of vrijgave geeft geen prijs", () => {
  assert.deepEqual(computeTax(KEULEN), { ok: false, reason: "rate_unverified", country: "DE", configVersion: TAX_CONFIG.version });
  const fr = computeTax({ ...NL_ONLY, legs: [{ country: "NL", fiscalKm: 50 }, { country: "FR", fiscalKm: 50 }] });
  assert.equal(fr.ok, false);
  assert.equal(!fr.ok && fr.reason, "no_rule");
  const be = computeTax({ ...NL_ONLY, legs: [{ country: "BE", fiscalKm: 40 }] });
  assert.equal(!be.ok && be.reason, "rate_unverified");
});

test("OSS: B2C-rit NL → DE naar rato van de fiscale km, Duits tarief volgt de vervoersafstand", () => {
  const r = computeTax(KEULEN, DE_RELEASED);
  assert.ok(r.ok);
  const de = r.lines.find((l) => l.country === "DE")!;
  const nl = r.lines.find((l) => l.country === "NL")!;
  assert.equal(de.regime, "oss");
  assert.equal(de.ratePct, 19, "> 50 km → standaardtarief");
  assert.equal(nl.ratePct, 9);
  // Netto verdeeld naar rato van 260 : 270 km.
  assert.ok(Math.abs(nl.netCents / (nl.netCents + de.netCents) - 260 / 530) < 0.001);
  assert.equal(r.netCents + r.vatCents, r.grossCents);
  const kort = computeTax({ ...KEULEN, legs: [{ country: "NL", fiscalKm: 20 }, { country: "DE", fiscalKm: 25 }], passengerRouteKm: 45 }, DE_RELEASED);
  assert.ok(kort.ok);
  assert.equal(kort.lines.find((l) => l.country === "DE")!.ratePct, 7, "≤ 50 km → verlaagd tarief");
});

test("B2B, partner en periode: elk apart beoordeeld", () => {
  const b2b = computeTax({ ...KEULEN, customer: { kind: "b2b", vatId: "NL000000000B01", country: "NL" } }, DE_RELEASED);
  assert.ok(b2b.ok);
  assert.equal(b2b.lines.find((l) => l.country === "DE")!.regime, "local_registration", "DE: geen verlegging voor taxivervoer");
  const partner = computeTax({ ...NL_ONLY, execution: "partner" });
  assert.equal(!partner.ok && partner.reason, "not_released");
  const voor = computeTax({ ...NL_ONLY, serviceDate: "2018-12-31" });
  assert.equal(!voor.ok && voor.reason, "no_rule", "vóór de geldigheid van 9% geen prijs");
  const beB2b = computeTax({ ...NL_ONLY, legs: [{ country: "BE", fiscalKm: 30 }], customer: { kind: "b2b", vatId: "x", country: "BE" } }, {
    ...TAX_CONFIG,
    rules: TAX_CONFIG.rules.map((r) => (r.country === "BE" ? { ...r, rateStatus: "verified" } : r)),
  });
  assert.equal(!beB2b.ok && beB2b.reason, "regime_unknown");
});

test("reproduceerbaar: dezelfde invoer en versie geven dezelfde hash; een nieuwe versie niet", () => {
  const a = computeTax(NL_ONLY);
  const b = computeTax(NL_ONLY);
  const c = computeTax(NL_ONLY, { ...TAX_CONFIG, version: "2027-01-01.1" });
  assert.ok(a.ok && b.ok && c.ok);
  assert.equal(a.breakdownHash, b.breakdownHash);
  assert.notEqual(a.breakdownHash, c.breakdownHash);
  assert.equal(c.configVersion, "2027-01-01.1");
});

test("EU-KOR is voorzien maar niet geïmplementeerd; ongeldige invoer geeft geen prijs", () => {
  const kor = computeTax(NL_ONLY, { ...TAX_CONFIG, euSmallBusinessScheme: true as never });
  assert.equal(!kor.ok && kor.reason, "eu_small_business_not_implemented");
  for (const bad of [{ netBeforePaymentCents: 0 }, { legs: [] }, { serviceDate: "15-04-2027" }]) {
    const r = computeTax({ ...NL_ONLY, ...bad } as TaxInput);
    assert.equal(!r.ok && r.reason, "invalid_input", JSON.stringify(bad));
  }
});

test("eerste vrijgave: alleen Nederlands eigen personenvervoer; de module hangt nog niet in de live prijsketen", () => {
  assert.deepEqual(Object.keys(TAX_CONFIG.release), ["NL"]);
  assert.deepEqual(TAX_CONFIG.release.NL, { own: { b2c: true, b2b: true } });
  for (const f of ["lib/pricing/service.ts", "lib/pricing/engine.ts", "app/api/pricing/quote/route.ts", "app/api/bookings/route.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /pricing\/tax/, `${f} gebruikt de fiscale module al`);
  }
});
