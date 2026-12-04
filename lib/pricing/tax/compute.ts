// SERVER-ONLY. Centrale fiscale stap van de prijsengine: van nettoprijs
// (rendement vóór btw) naar één klantprijs incl. btw, met een reproduceerbare
// uitsplitsing per land. Geen tweede engine: de prijsengine levert de netto
// kostprijs en de fiscale vervoersafstand per land; deze module voegt alleen
// btw en bruto-afhankelijke betaalkosten toe.
//
// Fiscale afstand ≠ operationele km. Alleen de km mét klant aan boord tellen
// (art. 48 btw-richtlijn: plaats van dienst naar rato van de afgelegde
// afstand). Aanrit en lege km zijn kostprijs en horen hier NIET in.
import { createHash } from "node:crypto";
import {
  TAX_CONFIG,
  type CountryCode,
  type CountryTaxRule,
  type CustomerKind,
  type Execution,
  type Regime,
  type TaxConfig,
} from "./config";

export type FiscalLeg = { country: CountryCode; fiscalKm: number };

export type TaxInput = {
  /** Netto kosten + rendement excl. btw en excl. betaalkosten, in cent. */
  netBeforePaymentCents: number;
  /** Fiscale vervoersafstand per land (km met klant aan boord). */
  legs: FiscalLeg[];
  /** Totale vervoersafstand van de rit (voor afstandsafhankelijke tarieven). */
  passengerRouteKm: number;
  customer: { kind: "b2c" } | { kind: "b2b"; vatId: string; country: CountryCode };
  execution: Execution;
  /** Prestatiedatum YYYY-MM-DD: bepaalt welke regel geldt. */
  serviceDate: string;
  /** Betaalkosten over de bruto prijs: percentage (fractie) + vast bedrag in cent. */
  payment: { pct: number; fixedCents: number };
};

export type TaxLine = {
  country: CountryCode;
  fiscalKm: number;
  ratePct: number;
  regime: Regime;
  netCents: number;
  vatCents: number;
};

export type TaxBlockReason =
  | "invalid_input"
  | "no_rule" // land of periode ontbreekt → nooit terugvallen op NL
  | "rate_unverified"
  | "regime_unknown"
  | "regime_unverified"
  | "not_released"
  | "eu_small_business_not_implemented";

export type TaxResult =
  | {
      ok: true;
      configVersion: string;
      /** Eén klantprijs incl. btw, naar boven afgerond op hele euro's. */
      grossCents: number;
      netCents: number;
      vatCents: number;
      paymentFeeCents: number;
      lines: TaxLine[];
      /** sha256 over invoer, configversie en uitsplitsing: reproduceerbaar. */
      breakdownHash: string;
    }
  | { ok: false; reason: TaxBlockReason; country?: CountryCode; configVersion: string };

function ruleFor(config: TaxConfig, country: CountryCode, date: string): CountryTaxRule | null {
  return (
    config.rules.find(
      (r) => r.country === country && r.validFrom <= date && (r.validTo === null || date <= r.validTo)
    ) ?? null
  );
}

function rateFor(rule: CountryTaxRule, passengerRouteKm: number): number {
  if (rule.rate.kind === "flat") return rule.rate.ratePct;
  return passengerRouteKm <= rule.rate.thresholdKm ? rule.rate.reducedPct : rule.rate.standardPct;
}

/** Verdeelt een bedrag in hele centen naar rato (grootste-rest-methode). */
function allocate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  const raw = weights.map((w) => (totalCents * w) / sum);
  const out = raw.map(Math.floor);
  let rest = totalCents - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    out[i] += 1;
    rest -= 1;
  }
  return out;
}

export function computeTax(input: TaxInput, config: TaxConfig = TAX_CONFIG): TaxResult {
  const blocked = (reason: TaxBlockReason, country?: CountryCode): TaxResult => ({
    ok: false,
    reason,
    ...(country ? { country } : {}),
    configVersion: config.version,
  });
  if ((config.euSmallBusinessScheme as boolean) !== false) return blocked("eu_small_business_not_implemented");
  const legs = input.legs.filter((l) => l.fiscalKm > 0);
  if (
    !Number.isFinite(input.netBeforePaymentCents) ||
    input.netBeforePaymentCents <= 0 ||
    legs.length === 0 ||
    legs.some((l) => !Number.isFinite(l.fiscalKm)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate) ||
    !(input.payment.pct >= 0 && input.payment.pct < 0.5) ||
    !(input.payment.fixedCents >= 0)
  ) {
    return blocked("invalid_input");
  }

  // Eén regel per land, samengevoegd.
  const byCountry = new Map<CountryCode, number>();
  for (const l of legs) byCountry.set(l.country, (byCountry.get(l.country) ?? 0) + l.fiscalKm);

  const customerKind: CustomerKind = input.customer.kind;
  const plan: Array<{ country: CountryCode; km: number; ratePct: number; regime: Regime }> = [];
  for (const [country, km] of byCountry) {
    const rule = ruleFor(config, country, input.serviceDate);
    if (!rule) return blocked("no_rule", country);
    if (rule.rateStatus !== "verified") return blocked("rate_unverified", country);
    const regime = rule.regime[customerKind];
    if (!regime) return blocked("regime_unknown", country);
    if (regime.status !== "verified") return blocked("regime_unverified", country);
    if (config.release[country]?.[input.execution]?.[customerKind] !== true) return blocked("not_released", country);
    plan.push({ country, km, ratePct: rateFor(rule, input.passengerRouteKm), regime: regime.regime });
  }

  // Gewogen btw-factor: netto wordt naar rato van de fiscale km verdeeld.
  const totalKm = plan.reduce((s, p) => s + p.km, 0);
  const vatFactor = plan.reduce((s, p) => s + (p.km / totalKm) * (1 + p.ratePct / 100), 0);
  // Betaalkosten hangen af van de bruto prijs → in de noemer, netto blijft gedekt.
  const netNeeded = (input.netBeforePaymentCents + input.payment.fixedCents) / (1 - input.payment.pct * vatFactor);
  const grossCents = Math.ceil((netNeeded * vatFactor) / 100) * 100;

  // Uitsplitsing die exact op de klantprijs sluit; afronding valt in de netto.
  const netTotal = Math.round(grossCents / vatFactor);
  const nets = allocate(netTotal, plan.map((p) => p.km));
  const lines: TaxLine[] = plan.map((p, i) => ({
    country: p.country,
    fiscalKm: Math.round(p.km * 10) / 10,
    ratePct: p.ratePct,
    regime: p.regime,
    netCents: nets[i],
    vatCents: Math.round((nets[i] * p.ratePct) / 100),
  }));
  const diff = grossCents - lines.reduce((s, l) => s + l.netCents + l.vatCents, 0);
  lines[lines.length - 1].netCents += diff;

  const netCents = lines.reduce((s, l) => s + l.netCents, 0);
  const vatCents = lines.reduce((s, l) => s + l.vatCents, 0);
  const paymentFeeCents = Math.round(grossCents * input.payment.pct + input.payment.fixedCents);
  const breakdownHash = createHash("sha256")
    .update(JSON.stringify({ v: config.version, input, lines, grossCents }))
    .digest("hex");
  return { ok: true, configVersion: config.version, grossCents, netCents, vatCents, paymentFeeCents, lines, breakdownHash };
}
