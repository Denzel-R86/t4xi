import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { nsStations, qualifyStationInput } from "./ns-stations";

// Regressie 30-11-2026: "Amsterdam Amstel" → outside_service_area, terwijl
// "Station Amsterdam Amstel, Amsterdam" een prijs gaf.

test("kale stationsnaam krijgt station en woonplaats", () => {
  assert.equal(qualifyStationInput("Amsterdam Amstel"), "Station Amsterdam Amstel, Amsterdam");
  assert.equal(qualifyStationInput("  amsterdam amstel "), "Station Amsterdam Amstel, Amsterdam");
});

test("alias met plaatsnaam ervoor wordt ook gekwalificeerd", () => {
  assert.equal(qualifyStationInput("Amsterdam CS"), "Station Amsterdam Centraal, Amsterdam");
  assert.equal(qualifyStationInput("Den Haag HS"), "Station Den Haag HS, 's-Gravenhage");
});

// 05-12-2026: een gewone plaatsnaam mag nooit naar het station worden gerouteerd.
test("gewone plaatsnamen blijven plaatsnamen", () => {
  for (const raw of ["Zwolle", "Haarlem", "Maastricht", "Nijkerk", "Den Bosch", "'s-Hertogenbosch", "Amsterdam", "Utrecht", "Venray", "Sassenheim"]) {
    assert.equal(qualifyStationInput(raw), raw, raw);
  }
});

test("geen enkele plaatsnaam uit de stationslijst wordt een station", () => {
  for (const city of new Set(nsStations.map((s) => s.city))) {
    assert.equal(qualifyStationInput(city), city, city);
  }
});

test("losse wijkaliassen zonder plaats blijven ongewijzigd", () => {
  for (const raw of ["Poort", "Amstel", "Buiten", "Lelylaan"]) assert.equal(qualifyStationInput(raw), raw, raw);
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
