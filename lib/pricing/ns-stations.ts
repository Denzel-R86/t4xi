/**
 * Alle Nederlandse treinstations.
 *
 * Bron: Rijden de Treinen open data (NS-brondata), dataset stations-2023-09-nl
 * (september 2023 — op moment van schrijven de nieuwste NL-stationsdownload):
 *   https://opendata.rijdendetreinen.nl/public/stations/stations-2023-09-nl.csv
 * Licentie: CC0 (publiek domein, "Creative Commons Zero").
 * 397 brondatarijen, land NL. Coördinaten komen uit die dataset; `city` is per
 * station bevestigd via PDOK reverse-geocoding (`/reverse?type=woonplaats`) op
 * de stationscoördinaten, zodat elk station de officiële PDOK-woonplaats
 * draagt in plaats van een geraden plaatsnaam.
 *
 * Uitgesloten: stationcode SHL (Schiphol Airport) — zie EXCLUDED_STATION_CODES
 * hieronder voor de reden. 397 − 1 = 396 stations in `nsStations`.
 *
 * Ruwe data staat in `ns-stations.json` (gegenereerd, geen handmatig te
 * onderhouden bestand) — dit bestand zet die data om naar het gedeelde
 * `LocalLocation`-model.
 */
import type { LocalLocation } from "./local-locations";
import stationsData from "./ns-stations.json";

type RawStation = {
  code: string;
  name: string;
  aliases: string[];
  city: string;
  lat: number;
  lng: number;
};

// NS-station "Schiphol Airport" (SHL) ligt vrijwel op dezelfde plek als de
// luchthaven zelf en heet in de brondata zelfs letterlijk "Schiphol Airport"
// — identiek aan een bestaande alias van `airport-ams`. Zonder uitzondering
// wint dat stationsnaam-record de zoekopdracht "schip" (naam-prefix > alias-
// prefix), waardoor een klant bij de trein-perronentree belandt in plaats van
// bij de luchthaven-entry die de vlucht-/aankomstlogica draagt. Voor dit
// product (taxi's van/naar Schiphol) voegt een apart stationsrecord hier niets
// toe, dus laten we het uitsluitend hier bewust weg — de overige 396 stations
// blijven ongemoeid.
const EXCLUDED_STATION_CODES = new Set(["SHL"]);

export const nsStations: LocalLocation[] = (stationsData as RawStation[])
  .filter((s) => !EXCLUDED_STATION_CODES.has(s.code))
  .map((s) => ({
    id: `station-${s.code.toLowerCase()}`,
    name: s.name,
    aliases: s.aliases,
    address: s.name,
    city: s.city,
    country: "Nederland",
    latitude: s.lat,
    longitude: s.lng,
    type: "popular_destination",
    category: "station",
  }));

function normalizeStationKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(new RegExp("[\\u0300-\\u036f]", "g"), "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Genormaliseerde plaatsnamen uit de stationslijst ("zwolle", "s hertogenbosch"). */
const placeKeys: ReadonlySet<string> = new Set(nsStations.map((s) => normalizeStationKey(s.city ?? "")));

/** Gangbare naam van een plaats waarvan de officiële naam anders luidt. */
const PLACE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "s gravenhage": ["den haag"],
};

/**
 * Alleen "<plaats> <stationsdeel>" ("Amsterdam Amstel", "Den Haag HS") is
 * ondubbelzinnig een station (05-12-2026). Een naam zonder plaats ervoor kan
 * zelf een plaats of dorp zijn ("Zwolle", "Venray", "Sassenheim", alias "Den
 * Bosch") en blijft dus ongewijzigd, net als losse wijkaliassen ("Poort").
 */
const stationByKey: ReadonlyMap<string, LocalLocation | null> = (() => {
  const map = new Map<string, LocalLocation | null>();
  for (const s of nsStations) {
    const city = normalizeStationKey(s.city ?? "");
    const prefixes = [city, ...(PLACE_ALIASES[city] ?? [])].filter(Boolean).map((p) => `${p} `);
    for (const name of [s.name, ...(s.aliases ?? [])]) {
      const k = normalizeStationKey(name);
      if (!prefixes.some((p) => k.startsWith(p))) continue;
      // Een sleutel die bij twee stations hoort is dubbelzinnig: dan niet kwalificeren.
      map.set(k, map.has(k) && map.get(k) !== s ? null : s);
    }
  }
  return map;
})();

/**
 * Kale stationsnaam → routeerbaar adres "Station <naam>, <woonplaats>".
 *
 * Waarom (2026-12-02): "Amsterdam Amstel" werd door de gemeentelookup buiten
 * de gemeente Amsterdam geplaatst en gaf daardoor `outside_service_area`,
 * terwijl "Station Amsterdam Amstel, Amsterdam" wel een prijs gaf. Alleen een
 * EXACTE match op naam of alias van één station wordt gekwalificeerd; adressen
 * met een komma of huisnummer, onbekende tekst, gewone plaatsnamen ("Zwolle",
 * "Den Bosch") en stationsnamen zonder plaats ervoor ("Venray") blijven ongewijzigd.
 * Raakt alleen de afstand-tariefroute (gemeente + routering), niet de vaste-
 * routeherkenning.
 */
export function qualifyStationInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[,\d]/.test(trimmed)) return raw;
  const key = normalizeStationKey(trimmed);
  // Een gewone plaatsnaam blijft altijd een plaatsnaam.
  if (placeKeys.has(key)) return raw;
  const station = stationByKey.get(key);
  if (!station) return raw;
  return `Station ${station.name}, ${station.city}`;
}
