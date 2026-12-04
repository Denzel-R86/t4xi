import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { qualifyStationInput } from "./ns-stations";

// Regressie 30-11-2026: "Amsterdam Amstel" → outside_service_area, terwijl
// "Station Amsterdam Amstel, Amsterdam" een prijs gaf.

test("kale stationsnaam krijgt station en woonplaats", () => {
  assert.equal(qualifyStationInput("Amsterdam Amstel"), "Station Amsterdam Amstel, Amsterdam");
  assert.equal(qualifyStationInput("  amsterdam amstel "), "Station Amsterdam Amstel, Amsterdam");
});

test("alias van één station wordt ook gekwalificeerd", () => {
  assert.equal(qualifyStationInput("Den Bosch"), "Station 's-Hertogenbosch, 's-Hertogenbosch");
});

test("adressen, onbekende tekst en lege invoer blijven ongewijzigd", () => {
  for (const raw of ["Damrak 1, Amsterdam", "Station Amsterdam Amstel, Amsterdam", "Keizersgracht 12", "Nergensdorp", ""]) {
    assert.equal(qualifyStationInput(raw), raw);
  }
});

test("alleen de afstand-tariefroute gebruikt de kwalificatie, niet de vaste-routeherkenning", () => {
  const src = readFileSync("lib/pricing/service.ts", "utf8");
  assert.match(src, /qualifyStationInput\(pickupRaw\),\s*qualifyStationInput\(dropoffRaw\)/);
  assert.match(src, /deps\.findLocation\(pickupRaw\)/);
});
