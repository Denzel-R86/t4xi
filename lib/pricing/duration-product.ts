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
  /**
   * Operationele buffer per opdracht in minuten (eerder aanwezig zijn,
   * overdracht, voertuig klaarzetten). Telt als gewerkte, onbetaalde tijd.
   */
  bufferMinutesPerJob: number;
  /** Parkeerkosten per uur dat de chauffeur ter plaatse wacht, excl. btw, cent. */
  stayParkingPerHourCents: number;
};

export type DurationProductType = "day_trip" | "hourly" | "wedding" | "event";
export type DayTripMode = "drop_and_pick" | "driver_stays";

/** Eén gemeten rijtraject (uit de bestaande routing). */
export type Leg = { km: number; min: number };

export type DurationQuoteInput = {
  type: DurationProductType;
  /**
   * Brengen en ophalen, of chauffeur blijft beschikbaar. Voor elk duurproduct;
   * zonder waarde: chauffeur blijft. Brengen en ophalen vraagt een bestemming.
   */
  mode?: DayTripMode;
  /** Verblijfsduur (dagtocht, brengen en ophalen) of dienstduur (uurproduct). */
  hours: number;
  /** Standplaats → ophaaladres. */
  approach: Leg;
  /** Ophaaladres → bestemming (dagtocht en brengen/ophalen). */
  outbound?: Leg;
  /** Bestemming → standplaats (alleen dagtocht met brengen en ophalen). */
  destinationToBase?: Leg;
  /**
   * Dagtocht met tweede bestemming (bijv. Delft → Den Haag, 05-12-2026): de rit
   * tussen beide bestemmingen tijdens het verblijf. Telt volledig mee.
   */
  intermediate?: Leg;
  /** Laatste bestemming → ophaaladres; ontbreekt: gelijk aan `outbound`. */
  inbound?: Leg;
  /** Brengen en ophalen met tweede bestemming: standplaats ↔ tweede bestemming. */
  secondDestinationToBase?: Leg;
  /** Afzetadres → standplaats (lege terugweg aan het eind). */
  returnToBase: Leg;
  passengers: number;
  /** Parkeren en andere doorbelaste kosten excl. btw, in cent. */
  extraCostCents?: number;
  vatRate: number;
};

export type DurationLeg = {
  kind: "approach" | "buffer" | "outbound" | "stay" | "intermediate" | "service" | "inbound" | "reposition" | "return_to_base";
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
      /** Brengen en ophalen: gekozen tussenvorm (goedkoopste). */
      betweenLegs: "reposition" | "wait" | null;
      /**
       * INTERN (nooit naar de klant): kostenopbouw excl. btw in cent, voor
       * rendementsrapportage. Beloning = gewerkte uren × uurbeloning.
       */
      costs: DurationCostBreakdown;
    }
  | { available: false; reason: "not_configured" | "invalid_input" | "capacity_exceeded" | "too_long" };

export type DurationCostBreakdown = {
  vehicleCents: number;
  rewardCents: number;
  fixedCents: number;
  parkingAndPassThroughCents: number;
  riskCents: number;
  paymentCents: number;
  marginCents: number;
  vatCents: number;
};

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
    !nonNeg(c.bufferMinutesPerJob) || !nonNeg(c.stayParkingPerHourCents) ||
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
    bufferMinutesPerJob: c.bufferMinutesPerJob as number,
    stayParkingPerHourCents: c.stayParkingPerHourCents as number,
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

  const legs: DurationLeg[] = [
    { kind: "approach", ...input.approach, paid: false },
    { kind: "buffer", km: 0, min: rates.bufferMinutesPerJob, paid: false },
  ];
  let stayHours = 0;
  let customerServiceHours: number;
  let minimumHours: number;
  let betweenLegs: "reposition" | "wait" | null = null;
  /** Uren dat de chauffeur ter plaatse wacht (parkeren). */
  let waitingHours = 0;
  const mode: DayTripMode = input.mode === "drop_and_pick" ? "drop_and_pick" : "driver_stays";
  const hourlyService = input.type !== "day_trip" && mode === "driver_stays";

  if (!hourlyService) {
    // Dagtocht (beide vormen) en brengen/ophalen bij een uurproduct: heen naar
    // de bestemming, verblijf, terug naar het ophaaladres.
    if (!validLeg(input.outbound)) return { available: false, reason: "invalid_input" };
    const mid = input.intermediate;
    if (mid !== undefined && !validLeg(mid)) return { available: false, reason: "invalid_input" };
    if (input.inbound !== undefined && !validLeg(input.inbound)) return { available: false, reason: "invalid_input" };
    stayHours = input.hours;
    minimumHours = 1;
    if (stayHours < minimumHours) return { available: false, reason: "invalid_input" };
    const out = input.outbound;
    const inb = input.inbound ?? out;
    legs.push({ kind: "outbound", ...out, paid: true });
    if (mode === "driver_stays") {
      legs.push({ kind: "stay", km: 0, min: stayHours * 60, paid: true });
      waitingHours = stayHours;
      // Tweede bestemming: de chauffeur rijdt de klant ernaartoe (betaalde rit).
      if (mid) legs.push({ kind: "intermediate", ...mid, paid: true });
    } else {
      // Brengen en ophalen: de engine kiest automatisch de goedkoopste
      // tussenvorm — terug naar de standplaats en weer heen, of ter plaatse
      // wachten. Een toekomstige, nog niet geboekte rit telt nooit mee.
      // Met een tweede bestemming haalt de chauffeur daar op: bij wachten rijdt
      // hij zelf (leeg) van de eerste naar de tweede bestemming.
      const back = input.destinationToBase;
      const backSecond = mid ? input.secondDestinationToBase : back;
      const midCost = mid ? mid.km * rates.perKmCents + mid.min * (rates.perWorkedHourCents / 60) : 0;
      const waitCost = stayHours * (rates.perWorkedHourCents + rates.stayParkingPerHourCents) + midCost;
      const repositionPossible = validLeg(back) && validLeg(backSecond) && back.min + backSecond.min < stayHours * 60;
      const repositionCost = repositionPossible
        ? (back.km + backSecond.km) * rates.perKmCents + (back.min + backSecond.min) * (rates.perWorkedHourCents / 60)
        : Number.POSITIVE_INFINITY;
      if (repositionCost < waitCost) {
        betweenLegs = "reposition";
        legs.push({ kind: "reposition", km: back!.km, min: back!.min, paid: false });
        legs.push({ kind: "reposition", km: backSecond!.km, min: backSecond!.min, paid: false });
      } else {
        betweenLegs = "wait";
        legs.push({ kind: "stay", km: 0, min: stayHours * 60, paid: false });
        waitingHours = stayHours;
        if (mid) legs.push({ kind: "intermediate", ...mid, paid: false });
      }
    }
    legs.push({ kind: "inbound", ...inb, paid: true });
    const midServiceMin = mid && mode === "driver_stays" ? mid.min : 0;
    customerServiceHours = (out.min + midServiceMin + inb.min) / 60 + stayHours;
  } else {
    // Uurdienst (chauffeur per uur, bruiloft, event): de chauffeur rijdt de
    // klant gedurende de dienstduur en eindigt op het ophaaladres.
    minimumHours = rates.minServiceHours[input.type as "hourly" | "wedding" | "event"];
    const serviceHours = Math.max(input.hours, minimumHours);
    legs.push({ kind: "service", km: serviceHours * rates.serviceKmPerHour, min: serviceHours * 60, paid: true });
    customerServiceHours = serviceHours;
  }
  legs.push({ kind: "return_to_base", ...input.returnToBase, paid: false });

  const workedMin = legs.reduce((s, l) => s + l.min, 0);
  const workedHours = workedMin / 60;
  if (workedHours > MAX_WORKED_HOURS) return { available: false, reason: "too_long" };
  const totalKm = legs.reduce((s, l) => s + l.km, 0);

  const vehicleCents = totalKm * rates.perKmCents;
  const rewardCents = workedHours * rates.perWorkedHourCents;
  const parkingAndPassThroughCents = waitingHours * rates.stayParkingPerHourCents + (input.extraCostCents ?? 0);
  const costExVatCents = vehicleCents + rewardCents + rates.fixedPerJobCents + parkingAndPassThroughCents;
  const { priceExVatCents, priceCents, denominator, vat } = toPrice(costExVatCents, rates, input.vatRate);
  // Extra uur: wachten kost gebonden tijd (en parkeren); bij een uurdienst
  // ook de kilometers die in dat uur gereden worden.
  const extraHourCostCents = hourlyService
    ? rates.perWorkedHourCents + rates.serviceKmPerHour * rates.perKmCents
    : rates.perWorkedHourCents + (waitingHours > 0 ? rates.stayParkingPerHourCents : 0);
  const extraHourPriceCents = Math.ceil(((extraHourCostCents / denominator) * vat) / 100) * 100;

  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    available: true,
    type: input.type,
    mode: hourlyService ? null : mode,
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
    costs: costBreakdown(costExVatCents, rewardCents, vehicleCents, rates, parkingAndPassThroughCents, priceCents, vat),
  };
}

/**
 * Kostenopbouw per post. Gerekend over de werkelijke klantprijs (naar boven
 * afgerond op hele euro's): de afronding valt in de marge, nooit in de kosten.
 */
function costBreakdown(
  costExVatCents: number,
  rewardCents: number,
  vehicleCents: number,
  rates: DurationRates,
  parkingAndPassThroughCents: number,
  priceCents: number,
  vat: number
): DurationCostBreakdown {
  const netCents = priceCents / vat;
  const riskCents = netCents * rates.riskShare;
  const paymentCents = priceCents * rates.paymentPct + rates.paymentFixedCents;
  const marginCents = netCents - costExVatCents - riskCents - paymentCents;
  const r = Math.round;
  return {
    vehicleCents: r(vehicleCents),
    rewardCents: r(rewardCents),
    fixedCents: r(rates.fixedPerJobCents),
    parkingAndPassThroughCents: r(parkingAndPassThroughCents),
    riskCents: r(riskCents),
    paymentCents: r(paymentCents),
    marginCents: r(marginCents),
    vatCents: r(priceCents - netCents),
  };
}
