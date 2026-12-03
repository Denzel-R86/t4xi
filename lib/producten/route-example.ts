import type { CityRates } from "@/lib/pricing/rate-card";

/**
 * Eén vaste SELECTIE als voorbeeldroute op /producten. Prijs komt live uit
 * `loadRateCard()` (dezelfde bron als /tarieven en /api/pricing/quote), nooit
 * hardgecodeerd. Ontbreekt de route, dan tonen we geen bedrag.
 */
export const PRODUCT_ROUTE_EXAMPLE = { citySlug: "amsterdam", from: "Amsterdam Centrum" } as const;

export type RouteExample = { route: string; price: number };

export function findRouteExample(
  cities: CityRates[],
  selection: { citySlug: string; from: string } = PRODUCT_ROUTE_EXAMPLE
): RouteExample | null {
  const city = cities.find((c) => c.citySlug === selection.citySlug);
  const entry = city?.toSchiphol.find((r) => r.from === selection.from);
  if (!entry || !Number.isFinite(entry.single) || entry.single <= 0) return null;
  return { route: `${entry.from} → ${entry.to}`, price: entry.single };
}
