// SERVER-ONLY. Bedragen voor events en bruiloften op /producten uit de centrale
// engine (duurproduct), nooit uit vaste tekst.
import { amsterdamDepartureIso } from "@/lib/pricing/departure-time";
import { previewQuote } from "@/lib/pricing/service";
import { CATALOG_REFERENCE_PICKUP } from "@/lib/dagtochten-prices";

export type EventProductKey = "wedding" | "event";
export type EventPrice = { priceCents: number; extraHourPriceCents: number; hours: number };

/** Standaardduur waarop het "vanaf"-bedrag is gebaseerd (= minimale dienstduur). */
export const EVENT_REFERENCE_HOURS: Record<EventProductKey, number> = { wedding: 4, event: 3 };

export async function loadEventPrices(
  now: Date = new Date(),
  quote: typeof previewQuote = previewQuote
): Promise<Record<EventProductKey, EventPrice | null>> {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + 7);
  const departureAt = amsterdamDepartureIso(d.toISOString().slice(0, 10), "14:00") ?? undefined;
  const one = async (type: EventProductKey): Promise<EventPrice | null> => {
    try {
      const q = await quote({
        pickup: CATALOG_REFERENCE_PICKUP,
        dropoff: CATALOG_REFERENCE_PICKUP,
        passengers: 1,
        ...(departureAt ? { departureAt } : {}),
        product: { type, hours: EVENT_REFERENCE_HOURS[type] },
      });
      if (!q.available || !q.durationProduct) return null;
      return { priceCents: q.priceCents, extraHourPriceCents: q.durationProduct.extraHourPriceCents, hours: q.durationProduct.hours };
    } catch {
      return null;
    }
  };
  const [wedding, event] = await Promise.all([one("wedding"), one("event")]);
  return { wedding, event };
}
