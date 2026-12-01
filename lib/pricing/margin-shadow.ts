// ─────────────────────────────────────────────────────────────────────────────
// Rendementsbewaking in SHADOW (fase 1). Puur rekenwerk, uitsluitend voor de
// interne aanvraaglog `pricing_quote_logs.price_breakdown.marginShadow`.
//
// Harde eigenschappen:
//   1. Raakt NOOIT de klantprijs, de boeking, de betaling, de routekeuze of het
//      API-antwoord. Het resultaat wordt alleen in `logQuote` berekend — dat
//      draait ná het antwoord aan de klant en schrijft naar een tabel zonder
//      publieke leesrechten.
//   2. De parameters staan NIET in de code. Ze komen uit één server-only
//      omgevingsvariabele (`PRICING_MARGIN_SHADOW`, nooit `NEXT_PUBLIC_*`).
//      Ontbreekt die of is hij ongeldig, dan is de bewaking uit en verandert er
//      niets. De repository is publiek; interne kostenparameters, margenormen
//      en ondernemersbeloning horen daar niet in.
//   3. Marge wordt gemeten over OMZET EXCLUSIEF BTW.
//   4. Alleen eigen uitvoering wordt berekend. Partneruitvoering is nog niet te
//      toetsen (geen inkoopprofiel) en wordt expliciet als ontbrekend gelogd,
//      in plaats van met een verzonnen inkoopprijs.
//
// De uitkomst is diagnostiek bij een nog niet goedgekeurde financiële
// grondslag — een scenario, geen besluit en geen prijsadvies.
// ─────────────────────────────────────────────────────────────────────────────

/** Naam van de server-only omgevingsvariabele. Bewust geen NEXT_PUBLIC-prefix. */
export const MARGIN_SHADOW_ENV = "PRICING_MARGIN_SHADOW";

export type MarginShadowConfig = {
  /** Vaste kosten per ritdeel, in cent, exclusief btw. */
  overheadCents: number;
  /** Kosten per gereden kilometer van de passagiersrit, in cent, exclusief btw. */
  perKmCents: number;
  /**
   * Kosten per passagiersminuut, in cent, exclusief btw — inclusief de
   * ondernemers- of chauffeursbeloning en de lege terugrit volgens de gekozen
   * dead-headlezing. Het is één parameter zodat er niets dubbel wordt geteld.
   */
  perPassengerMinuteCents: number;
  /** Minimale marge op omzet exclusief btw, als fractie (0 < x < 1). */
  minMargin: number;
  /** Doelmarge op omzet exclusief btw, als fractie (minMargin ≤ x < 1). */
  targetMargin: number;
  /** Vrij label om scenario's in de log uit elkaar te houden. */
  scenario: string;
};

export type MarginShadowInput = {
  /** Toegepaste klantprijs inclusief btw, in cent (retour indien geboekt). */
  priceCents: number;
  /** Btw-percentage van de rit (bijv. 9). */
  vatRate: number;
  /** Afstand van één ritdeel, km. */
  distanceKm: number;
  /** Rijtijd van één ritdeel, minuten. */
  estimatedDurationMin: number;
  /** Retour geboekt → twee ritdelen. */
  returnApplied: boolean;
};

export type MarginShadowResult = {
  scenario: string;
  basis: "own_execution";
  legs: number;
  revenueExVatCents: number;
  costCents: number;
  contributionCents: number;
  /** Marge op omzet exclusief btw, als fractie, afgerond op 4 decimalen. */
  margin: number;
  /** Minimale verkoopprijs inclusief btw die de minimale marge haalt, cent. */
  floorPriceCents: number;
  /** Verkoopprijs inclusief btw die de doelmarge haalt, cent. */
  targetPriceCents: number;
  belowFloor: boolean;
  belowTarget: boolean;
  /** Partneruitvoering is nog niet toetsbaar: er is geen inkoopprofiel. */
  partner: "missing_purchase_profile";
  /** Wat de berekening bewust niet meeneemt. */
  excludes: ReadonlyArray<"night_surcharge" | "parking" | "airport_waiting_cost" | "payment_fees">;
};

function finiteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Leest en valideert de configuratie. Elke afwijking → `null` (bewaking uit).
 * Gooit nooit: een fout hier mag de aanvraaglog niet laten falen.
 */
export function readMarginShadowConfig(
  env: Record<string, string | undefined> = process.env
): MarginShadowConfig | null {
  const raw = env[MARGIN_SHADOW_ENV];
  if (!raw || raw.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const c = parsed as Record<string, unknown>;
  if (
    !finiteNonNegative(c.overheadCents) ||
    !finiteNonNegative(c.perKmCents) ||
    !finiteNonNegative(c.perPassengerMinuteCents) ||
    typeof c.minMargin !== "number" ||
    typeof c.targetMargin !== "number" ||
    !(c.minMargin > 0 && c.minMargin < 1) ||
    !(c.targetMargin >= c.minMargin && c.targetMargin < 1)
  ) {
    return null;
  }
  const scenario = typeof c.scenario === "string" && c.scenario.trim() ? c.scenario.trim().slice(0, 40) : "default";
  return {
    overheadCents: c.overheadCents,
    perKmCents: c.perKmCents,
    perPassengerMinuteCents: c.perPassengerMinuteCents,
    minMargin: c.minMargin,
    targetMargin: c.targetMargin,
    scenario,
  };
}

/**
 * Rekent kostprijs, marge, vloer en doelprijs voor eigen uitvoering. `null` bij
 * onbruikbare invoer — nooit een exception.
 */
export function computeMarginShadow(
  input: MarginShadowInput,
  config: MarginShadowConfig
): MarginShadowResult | null {
  const { priceCents, vatRate, distanceKm, estimatedDurationMin } = input;
  if (
    !finiteNonNegative(priceCents) || priceCents === 0 ||
    !finiteNonNegative(vatRate) ||
    !finiteNonNegative(distanceKm) ||
    !finiteNonNegative(estimatedDurationMin)
  ) {
    return null;
  }
  const legs = input.returnApplied ? 2 : 1;
  const vatFactor = 1 + vatRate / 100;
  const revenueExVatCents = Math.round(priceCents / vatFactor);
  const costPerLeg =
    config.overheadCents +
    config.perKmCents * distanceKm +
    config.perPassengerMinuteCents * estimatedDurationMin;
  const costCents = Math.round(costPerLeg * legs);
  const contributionCents = revenueExVatCents - costCents;
  const margin = revenueExVatCents > 0 ? contributionCents / revenueExVatCents : -1;
  const floorPriceCents = Math.ceil((costCents / (1 - config.minMargin)) * vatFactor);
  const targetPriceCents = Math.ceil((costCents / (1 - config.targetMargin)) * vatFactor);
  return {
    scenario: config.scenario,
    basis: "own_execution",
    legs,
    revenueExVatCents,
    costCents,
    contributionCents,
    margin: Math.round(margin * 10_000) / 10_000,
    floorPriceCents,
    targetPriceCents,
    belowFloor: priceCents < floorPriceCents,
    belowTarget: priceCents < targetPriceCents,
    partner: "missing_purchase_profile",
    excludes: ["night_surcharge", "parking", "airport_waiting_cost", "payment_fees"],
  };
}

/**
 * Eén veilige ingang voor `logQuote`: leest de configuratie en rekent, of geeft
 * `null`. Vangt elke fout af zodat de aanvraaglog nooit door de bewaking faalt.
 */
export function marginShadowForLog(
  input: MarginShadowInput | null,
  env: Record<string, string | undefined> = process.env
): MarginShadowResult | null {
  try {
    if (!input) return null;
    const config = readMarginShadowConfig(env);
    if (!config) return null;
    return computeMarginShadow(input, config);
  } catch {
    return null;
  }
}
