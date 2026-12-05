import type { DurationProductRequest } from "@/lib/pricing/service";

/**
 * Eén validatie voor het `product`-veld van de quote- én boekings-API, zodat
 * preview en boeking exact dezelfde prijsbepalende invoer accepteren (anders
 * ontstaat bij het bevestigen een onvermijdelijke QUOTE_MISMATCH).
 */
export const DURATION_TYPES = ["day_trip", "hourly", "wedding", "event"] as const;
export const DAY_TRIP_MODES = ["drop_and_pick", "driver_stays"] as const;
/** Kleinste en grootste te kiezen duur in uren (halve uren toegestaan). */
export const DURATION_HOURS_MIN = 1;
export const DURATION_HOURS_MAX = 12;

export type DurationParse =
  | { ok: true; product: DurationProductRequest | null }
  | { ok: false; message: string };

export function parseDurationProduct(raw: unknown): DurationParse {
  if (raw === undefined || raw === null) return { ok: true, product: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "'product' moet een object zijn." };
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.type !== "string" || !(DURATION_TYPES as readonly string[]).includes(r.type)) {
    return { ok: false, message: "'product.type' is ongeldig." };
  }
  const type = r.type as DurationProductRequest["type"];
  const hours = r.hours;
  if (
    typeof hours !== "number" ||
    !Number.isFinite(hours) ||
    hours < DURATION_HOURS_MIN ||
    hours > DURATION_HOURS_MAX ||
    Math.round(hours * 2) !== hours * 2
  ) {
    return { ok: false, message: `'product.hours' moet tussen ${DURATION_HOURS_MIN} en ${DURATION_HOURS_MAX} liggen, in halve uren.` };
  }
  if (r.mode !== undefined && (typeof r.mode !== "string" || !(DAY_TRIP_MODES as readonly string[]).includes(r.mode))) {
    return { ok: false, message: "'product.mode' is ongeldig: brengen en ophalen, of chauffeur blijft." };
  }
  const mode = r.mode as DurationProductRequest["mode"] | undefined;
  // Tweede bestemming (alleen dagtocht): vrije adrestekst, zoals de bestemming.
  let via: string | undefined;
  if (r.via !== undefined && r.via !== null && r.via !== "") {
    if (typeof r.via !== "string" || r.via.trim().length < 3 || r.via.trim().length > 200) {
      return { ok: false, message: "'product.via' moet een adres van 3 tot 200 tekens zijn." };
    }
    if (type !== "day_trip") return { ok: false, message: "'product.via' kan alleen bij een dagtocht." };
    via = r.via.trim();
  }
  if (type === "day_trip") {
    if (!mode) {
      return { ok: false, message: "'product.mode' is verplicht bij een dagtocht: brengen en ophalen, of chauffeur blijft." };
    }
    return { ok: true, product: via ? { type, mode, hours, via } : { type, mode, hours } };
  }
  // Uurproduct: alleen "brengen en ophalen" is een aparte vorm; "chauffeur
  // blijft" is de uurdienst zelf en wordt genormaliseerd naar géén vorm, zodat
  // preview en boeking dezelfde vingerafdruk hebben.
  return { ok: true, product: mode === "drop_and_pick" ? { type, mode, hours } : { type, hours } };
}
