/**
 * TIJDELIJKE prijsindicaties voor duurproducten — GEEN prijsbron.
 *
 * Rekenkundig afgeleid op 2026-12-02 uit de eigenaarsgrondslag (beloning €45
 * per gewerkt uur, aanrit en lege terugweg volledig meegerekend). Ze staan op
 * /producten en /dagtochten als "indicatie", omdat deze producten nog niet
 * online te boeken zijn.
 *
 * Spelregels (besluit eigenaar 2026-12-04):
 * - Dit is de ENIGE plek met deze bedragen. Teksten bevatten alleen
 *   placeholders ({price}, {hours}, {extra}); quote, boeking en betaling lezen
 *   deze module nooit. Bewaakt door `lib/commercial-claims.test.ts`.
 * - De centrale duurprijsberekening (#119) vervangt deze module volledig; daarna
 *   wordt dit bestand verwijderd. Niet uitbreiden met nieuwe producten.
 * - Alleen Nederlandse ritten. Buitenlandse dagtochten blijven "op aanvraag"
 *   tot de fiscale module per land de btw bepaalt (geen terugval naar 9% NL).
 */
export const TIJDELIJKE_PRIJSINDICATIES = {
  /** Bruiloft, blok van 4 uur, incl. btw; extra uur dienst. */
  bruiloft: { priceEuro: 319, hours: 4, extraHourEuro: 71 },
  /** Chauffeur per uur en bedrijfsevent, per uur incl. btw (excl. aanrit). */
  perUur: { priceEuro: 71 },
  /** Dagtocht Keukenhof, retour met 3 uur verblijf, incl. btw. */
  keukenhof: { priceEuro: 449, hours: 3 },
  /** Dagtocht Delft & Den Haag, retour met 3 uur verblijf, incl. btw. */
  delft: { priceEuro: 499, hours: 3 },
  /** Dagtocht: extra uur verblijf (chauffeur wacht), incl. btw. */
  dagtochtExtraUurEuro: 59,
} as const;

/** "€449", "€1.029" — hele euro's, zoals de bestaande weergave. */
export function euroIndicatie(amountEuro: number): string {
  return `€${Math.round(amountEuro).toLocaleString("nl-NL")}`;
}

/**
 * Event-kaarten op /producten, in de volgorde van messages `producten.events`:
 * bruiloft, bedrijfsevent, congres, VIP/chauffeur per uur, toeristische dagtocht.
 * Vult de placeholders van één kaart; een kaart zonder indicatie blijft ongewijzigd.
 */
export function eventPrijsIndicatie(index: number, template: string): string {
  const p = TIJDELIJKE_PRIJSINDICATIES;
  const values: Array<Record<string, string> | null> = [
    { price: euroIndicatie(p.bruiloft.priceEuro), hours: String(p.bruiloft.hours), extra: euroIndicatie(p.bruiloft.extraHourEuro) },
    { price: euroIndicatie(p.perUur.priceEuro) },
    null,
    { price: euroIndicatie(p.perUur.priceEuro) },
    { price: euroIndicatie(p.keukenhof.priceEuro), hours: String(p.keukenhof.hours) },
  ];
  const v = values[index];
  if (!v) return template;
  return template.replace(/\{(price|hours|extra)\}/g, (m, key: string) => v[key] ?? m);
}
