// SERVER-ONLY. Catalogusbedragen voor dagtochten uit de centrale engine.
import { amsterdamDepartureIso } from "@/lib/pricing/departure-time";
import { previewQuote } from "@/lib/pricing/service";
import { getRoutes, type Route } from "@/lib/dagtochten";

/** Referentie-ophaaladres voor het catalogusbedrag (getoond als "vanaf Amsterdam Centraal"). */
export const CATALOG_REFERENCE_PICKUP = "Station Amsterdam Centraal, Amsterdam";

export type CatalogPrice = { priceCents: number; extraHourPriceCents: number; stayHours: number };

/** Eerstvolgende dinsdag 09:00 (Amsterdam) als representatief vertrekmoment. */
function referenceDeparture(now: Date): string | undefined {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + ((9 - d.getUTCDay()) % 7 || 7));
  const iso = d.toISOString().slice(0, 10);
  return amsterdamDepartureIso(iso, "09:00") ?? undefined;
}

/**
 * Bedrag per dagtocht met een `bookingDestination`. Geen bedrag (null) als de
 * engine geen prijs geeft (geen configuratie, routing onbereikbaar, buiten NL):
 * de catalogus toont dan geen bedrag, nooit een vaste tekst als terugval.
 */
export async function loadCatalogPrices(
  now: Date = new Date(),
  quote: typeof previewQuote = previewQuote
): Promise<Record<string, CatalogPrice | null>> {
  const departureAt = referenceDeparture(now);
  const routes: Route[] = getRoutes("nl").filter((r) => r.bookingDestination && r.stayHours);
  const entries = await Promise.all(
    routes.map(async (r): Promise<[string, CatalogPrice | null]> => {
      try {
        const q = await quote({
          pickup: CATALOG_REFERENCE_PICKUP,
          dropoff: r.bookingDestination!,
          passengers: 1,
          ...(departureAt ? { departureAt } : {}),
          product: { type: "day_trip", mode: "driver_stays", hours: r.stayHours!, ...(r.bookingVia ? { via: r.bookingVia } : {}) },
        });
        if (!q.available || !q.durationProduct) return [r.slug, null];
        return [r.slug, { priceCents: q.priceCents, extraHourPriceCents: q.durationProduct.extraHourPriceCents, stayHours: r.stayHours! }];
      } catch {
        return [r.slug, null];
      }
    })
  );
  return Object.fromEntries(entries);
}

