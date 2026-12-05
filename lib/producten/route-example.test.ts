import assert from "node:assert/strict";
import { test } from "node:test";
import type { CityRates } from "@/lib/pricing/rate-card";
import { findRouteExample } from "./route-example";

const entry = (from: string, single: number) => ({ from, to: "Schiphol", distanceKm: 20, single, retour: null, isCatchAll: false });
const cities = [
  { citySlug: "amsterdam", cityName: "Amsterdam", toSchiphol: [entry("Amsterdam Zuidas", 50), entry("Amsterdam Centrum", 61)], intercity: [], otherAirports: [] },
] as unknown as CityRates[];

test("voorbeeldroute: prijs komt uit de rate card", () => {
  assert.deepEqual(findRouteExample(cities), { route: "Amsterdam Centrum → Schiphol", price: 61 });
});

test("voorbeeldroute: ontbrekende of ongeldige route geeft geen bedrag", () => {
  assert.equal(findRouteExample([]), null);
  assert.equal(findRouteExample(cities, { citySlug: "amsterdam", from: "Onbekend" }), null);
  const zero = [{ ...cities[0], toSchiphol: [entry("Amsterdam Centrum", 0)] }] as unknown as CityRates[];
  assert.equal(findRouteExample(zero), null);
});
