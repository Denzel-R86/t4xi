// Clientveilige helpers voor duurproducten in de boekingsflow. De prijs komt
// uitsluitend van /api/pricing/quote; hier staat geen enkel tarief.
import { DAY_TRIP_MODES, DURATION_HOURS_MAX, DURATION_HOURS_MIN, DURATION_TYPES } from "@/lib/pricing/duration-request";

export type BookingDurationType = (typeof DURATION_TYPES)[number];
export type BookingDayTripMode = (typeof DAY_TRIP_MODES)[number];
/** `via`: tweede bestemming van een dagtocht (bijv. Den Haag na Delft). */
export type BookingProduct = { type: BookingDurationType; mode?: BookingDayTripMode; hours: number; via?: string };

/**
 * Uurdienst: een uurproduct waarbij de chauffeur blijft. Die eindigt op het
 * ophaaladres en heeft geen aparte bestemming. Een dagtocht en "brengen en
 * ophalen" (bij elk product) hebben wél een bestemming.
 */
export function isHourlyService(product: Pick<BookingProduct, "type" | "mode">): boolean {
  return product.type !== "day_trip" && product.mode !== "drop_and_pick";
}

/** Kiesbare duren in halve uren. */
export function durationOptions(): number[] {
  const out: number[] = [];
  for (let h = DURATION_HOURS_MIN; h <= DURATION_HOURS_MAX; h += 0.5) out.push(h);
  return out;
}

/** Deep-link (?product=day_trip&mode=driver_stays&hours=3) → product, of null. */
export function productFromQuery(q: { product?: string; mode?: string; hours?: string; via?: string }): BookingProduct | null {
  const type = q.product;
  if (!type || !(DURATION_TYPES as readonly string[]).includes(type)) return null;
  const parsed = q.hours !== undefined && /^\d{1,2}(\.5)?$/.test(q.hours) ? Number(q.hours) : NaN;
  const fallback = type === "day_trip" ? 3 : type === "wedding" ? 4 : 3;
  const hours = Number.isFinite(parsed) && parsed >= DURATION_HOURS_MIN && parsed <= DURATION_HOURS_MAX ? parsed : fallback;
  const mode = (DAY_TRIP_MODES as readonly string[]).includes(q.mode ?? "") ? (q.mode as BookingDayTripMode) : undefined;
  if (type === "day_trip") {
    const via = q.via?.trim();
    return via && via.length >= 3 && via.length <= 200
      ? { type, mode: mode ?? "driver_stays", hours, via }
      : { type, mode: mode ?? "driver_stays", hours };
  }
  return mode === "drop_and_pick" ? { type: type as BookingDurationType, mode, hours } : { type: type as BookingDurationType, hours };
}

/** Wat de server terugstuurt als samenvatting (zie DurationProductSummary). */
export type QuoteDurationSummary = {
  type: BookingDurationType;
  mode: BookingDayTripMode | null;
  hours: number;
  stayHours: number;
  customerServiceHours: number;
  minimumHours: number;
  extraHourPriceCents: number;
  betweenLegs: "reposition" | "wait" | null;
  via: string | null;
};

export function parseQuoteDuration(raw: unknown): QuoteDurationSummary | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  if (typeof r.type !== "string" || !(DURATION_TYPES as readonly string[]).includes(r.type)) return undefined;
  const summary = {
    type: r.type as BookingDurationType,
    mode: r.mode === "drop_and_pick" || r.mode === "driver_stays" ? r.mode : null,
    hours: num(r.hours),
    stayHours: num(r.stayHours),
    customerServiceHours: num(r.customerServiceHours),
    minimumHours: num(r.minimumHours),
    extraHourPriceCents: num(r.extraHourPriceCents),
    betweenLegs: r.betweenLegs === "reposition" || r.betweenLegs === "wait" ? r.betweenLegs : null,
    via: typeof r.via === "string" && r.via ? r.via : null,
  } satisfies QuoteDurationSummary;
  return [summary.hours, summary.customerServiceHours, summary.extraHourPriceCents].some(Number.isNaN) ? undefined : summary;
}
