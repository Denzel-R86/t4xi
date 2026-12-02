// ─────────────────────────────────────────────────────────────────────────────
// Duurproducten in de CENTRALE prijsengine: dagtochten, chauffeur per uur,
// bruiloften en events. Geen tweede engine: dit is een pure rekenmodule die de
// quote-API (lib/pricing/service.ts) aanroept met de rij-afstanden en rijtijden
// die de bestaande routing al levert (aanrijroute vanaf de standplaats uit het
// aanrijmodel, heen- en terugrit via getRoute).
//
// Drie tijden worden strikt gescheiden:
//   - verblijfsduur       : tijd die de klant ter bestemming doorbrengt;
//   - klantdiensttijd     : ophalen → terugbrengen (heen + verblijf + terug);
//   - gewerkte tijd       : alle chauffeurstijd die de rit kost, inclusief
//                           aanrijden, wachten/beschikbaar blijven en de lege
//                           terugweg naar de standplaats.
//
// Tarieven, beloning en margenormen staan NIET in de code (publieke repository).
// Ze komen uit één server-only omgevingsvariabele; zonder geldige configuratie
// geeft de module `unavailable` en valt de aanvraag terug op een offerte.
// ─────────────────────────────────────────────────────────────────────────────

/** Server-only configuratie. Bewust geen NEXT_PUBLIC-prefix. */
export const DURATION_RATES_ENV = "PRICING_DURATION_RATES";

export type DurationRates = {
  /** Kosten per gewerkt uur (beloning), excl. btw, in cent. */
  perWorkedHourCents: number;
  /** Voertuigkosten per gereden km (alle km), excl. btw, in cent. */
  perKmCents: number;
  /** Vaste kosten per ritdeel/opdracht, excl. btw, in cent. */
  fixedPerJobCents: number;
  /** Ondernemersrisico als fractie van de omzet excl. btw. */
  riskShare: number;
  /** Ondernemingsmarge als fractie van de omzet excl. btw. */
  marginShare: number;
  /** Betaalkosten: percentage van de prijs incl. btw + vast bedrag in cent. */
  paymentPct: number;
  paymentFixedCents: number;
  /** Gemiddelde km per uur tijdens een uurdienst (stadsrijden). */
  serviceKmPerHour: number;
  /** Minimale dienstduur per uurproduct, in uren. */
  minServiceHours: { hourly: number; wedding: number; event: number };
};

export type DurationProductType = "day_trip" | "hourly" | "wedding" | "event";
export type DayTripMode = "drop_and_pick" | "driver_stays";

/** Eén gemeten rijtraject (uit de bestaande routing). */
export type Leg = { km: number; min: number };

export type DurationQuoteInput = {
  type: DurationProductType;
  /** Alleen dagtocht: brengen en ophalen, of chauffeur blijft beschikbaar. */
  mode?: DayTripMode;
  /** Dagtocht: gewenste verblijfsduur. Uurproducten: gewenste dienstduur. */
  hours: number;
  /** Standplaats → ophaaladres. */
  approach: Leg;
  /** Ophaaladres → bestemming (dagtocht). Niet nodig voor uurproducten. */
  outbound?: Leg;
  /** Bestemming → standplaats (alleen dagtocht met brengen en ophalen). */
  destinationToBase?: Leg;
  /** Afzetadres → standplaats (lege terugweg aan het eind). */
  returnToBase: Leg;
  passengers: number;
  /** Parkeren en andere doorbelaste kosten excl. btw, in cent. */
  extraCostCents?: number;
  vatRate: number;
};

export type DurationLeg = {
  kind: "approach" | "outbound" | "stay" | "service" | "inbound" | "reposition" | "return_to_base";
  km: number;
  min: number;
  paid: boolean;
};

export type DurationQuote =
  | {
      available: true;
      type: DurationProductType;
      mode: DayTripMode | null;
      legs: DurationLeg[];
      stayHours: number;
      customerServiceHours: number;
      workedHours: number;
      totalKm: number;
      /** Kleinste duur die dit product toelaat (uurproducten: minimum dienstduur). */
      minimumHours: number;
      /** Prijs van één extra uur verblijf/dienst, incl. btw, cent. */
      extraHourPriceCents: number;
      priceExVatCents: number;
      priceCents: number;
      /** Dagtocht met brengen/ophalen: gekozen tussenvorm (goedkoopste). */
      betweenLegs: "reposition" | "wait" | null;
    }
  | { available: false; reason: "not_configured" | "invalid_input" | "capacity_exceeded" | "too_long" };

const MAX_PASSENGERS = 4;
/** Maximale gewerkte tijd per dag; daarboven is het een meerdaagse of partneropdracht. */
const MAX_WORKED_HOURS = 12;

function nonNeg(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function validLeg(l: Leg | undefined): l is Leg {
  return !!l && nonNeg(l.km) && nonNeg(l.min);
}
function fraction(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1;
}

export function readDurationRates(
  env: Record<string, string | undefined> = process.env
): DurationRates | null {
  const raw = env[DURATION_RATES_ENV];
  if (!raw || !raw.trim()) return null;
  let c: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    c = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const min = c.minServiceHours as Record<string, unknown> | undefined;
  if (
    !nonNeg(c.perWorkedHourCents) || !nonNeg(c.perKmCents) || !nonNeg(c.fixedPerJobCents) ||
    !fraction(c.riskShare) || !fraction(c.marginShare) || !fraction(c.paymentPct) ||
    !nonNeg(c.paymentFixedCents) || !nonNeg(c.serviceKmPerHour) ||
    !min || !nonNeg(min.hourly) || !nonNeg(min.wedding) || !nonNeg(min.event) ||
    (c.riskShare as number) + (c.marginShare as number) + 2 * (c.paymentPct as number) >= 1
  ) {
    return null;
  }
  return {
    perWorkedHourCents: c.perWorkedHourCents,
    perKmCents: c.perKmCents,
    fixedPerJobCents: c.fixedPerJobCents,
    riskShare: c.riskShare,
    marginShare: c.marginShare,
    paymentPct: c.paymentPct,
    paymentFixedCents: c.paymentFixedCents,
    serviceKmPerHour: c.serviceKmPerHour,
    minServiceHours: { hourly: min.hourly as number, wedding: min.wedding as number, event: min.event as number },
  };
}

/** Kosten → verkoopprijs. Dezelfde regel voor elk duurproduct. */
function toPrice(costExVatCents: number, rates: DurationRates, vatRate: number) {
  const vat = 1 + vatRate / 100;
  // Betaalkosten hangen af van de prijs incl. btw → meenemen in de noemer.
  const denominator = 1 - rates.riskShare - rates.marginShare - rates.paymentPct * vat;
  const priceExVatCents = Math.ceil((costExVatCents + rates.paymentFixedCents) / denominator);
  // Klantprijs incl. btw naar boven afgerond op hele euro's.
  const priceCents = Math.ceil((priceExVatCents * vat) / 100) * 100;
  return { priceExVatCents, priceCents, denominator, vat };
}

export function quoteDurationProduct(input: DurationQuoteInput, rates: DurationRates | null): DurationQuote {
  if (!rates) return { available: false, reason: "not_configured" };
  if (!nonNeg(input.hours) || input.hours <= 0 || !validLeg(input.approach) || !validLeg(input.returnToBase) || !nonNeg(input.vatRate)) {
    return { available: false, reason: "invalid_input" };
  }
  if (!Number.isInteger(input.passengers) || input.passengers < 1) return { available: false, reason: "invalid_input" };
  if (input.passengers > MAX_PASSENGERS) return { available: false, reason: "capacity_exceeded" };

  const legs: DurationLeg[] = [{ kind: "approach", ...input.approach, paid: false }];
  let stayHours = 0;
  let customerServiceHours: number;
  let minimumHours: number;
  let betweenLegs: "reposition" | "wait" | null = null;
  let mode: DayTripMode | null = null;

  if (input.type === "day_trip") {
    if (!validLeg(input.outbound)) return { available: false, reason: "invalid_input" };
    mode = input.mode === "drop_and_pick" ? "drop_and_pick" : "driver_stays";
    stayHours = input.hours;
    minimumHours = 1;
    if (stayHours < minimumHours) return { available: false, reason: "invalid_input" };
    const out = input.outbound;
    legs.push({ kind: "outbound", ...out, paid: true });
    if (mode === "driver_stays") {
      legs.push({ kind: "stay", km: 0, min: stayHours * 60, paid: true });
    } else {
      // Brengen en ophalen: de engine kiest automatisch de goedkoopste
      // tussenvorm — terug naar de standplaats en weer heen, of ter plaatse
      // wachten. Een toekomstige, nog niet geboekte rit telt nooit mee.
      const back = input.destinationToBase;
      const waitCost = stayHours * 60 * (rates.perWorkedHourCents / 60);
      const repositionPossible = validLeg(back) && back.min * 2 < stayHours * 60;
      const repositionCost = repositionPossible
        ? back.km * 2 * rates.perKmCents + back.min * 2 * (rates.perWorkedHourCents / 60)
        : Number.POSITIVE_INFINITY;
      if (repositionCost < waitCost) {
        betweenLegs = "reposition";
        legs.push({ kind: "reposition", km: back!.km, min: back!.min, paid: false });
        legs.push({ kind: "reposition", km: back!.km, min: back!.min, paid: false });
      } else {
        betweenLegs = "wait";
        legs.push({ kind: "stay", km: 0, min: stayHours * 60, paid: false });
      }
    }
    legs.push({ kind: "inbound", ...out, paid: true });
    customerServiceHours = (out.min * 2) / 60 + stayHours;
  } else {
    minimumHours = rates.minServiceHours[input.type];
    const serviceHours = Math.max(input.hours, minimumHours);
    legs.push({ kind: "service", km: serviceHours * rates.serviceKmPerHour, min: serviceHours * 60, paid: true });
    customerServiceHours = serviceHours;
  }
  legs.push({ kind: "return_to_base", ...input.returnToBase, paid: false });

  const workedMin = legs.reduce((s, l) => s + l.min, 0);
  const workedHours = workedMin / 60;
  if (workedHours > MAX_WORKED_HOURS) return { available: false, reason: "too_long" };
  const totalKm = legs.reduce((s, l) => s + l.km, 0);

  const costExVatCents =
    totalKm * rates.perKmCents +
    workedHours * rates.perWorkedHourCents +
    rates.fixedPerJobCents +
    (input.extraCostCents ?? 0);
  const { priceExVatCents, priceCents, denominator, vat } = toPrice(costExVatCents, rates, input.vatRate);
  // Extra uur: bij een dagtocht alleen gebonden tijd; bij een uurdienst ook de
  // kilometers die in dat uur gereden worden.
  const extraHourCostCents =
    rates.perWorkedHourCents + (input.type === "day_trip" ? 0 : rates.serviceKmPerHour * rates.perKmCents);
  const extraHourPriceCents = Math.ceil(((extraHourCostCents / denominator) * vat) / 100) * 100;

  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    available: true,
    type: input.type,
    mode,
    legs,
    stayHours,
    customerServiceHours: round(customerServiceHours),
    workedHours: round(workedHours),
    totalKm: round(totalKm),
    minimumHours,
    extraHourPriceCents,
    priceExVatCents,
    priceCents,
    betweenLegs,
  };
}
