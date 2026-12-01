import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Bewaakt de commerciële claimcorrectie van /producten en de zakelijke blokken.
// Zakelijke proposities (Airport Membership, zakelijk vervoersplan, hotel, events)
// blijven bestaan, maar worden op offertebasis aangeboden: geen universele
// pakketprijzen, geen voordeelclaim tegen een referentieprijs die niet in het
// eigen tarief bestaat, en geen beloften over functionaliteit die er niet is.

const nl = JSON.parse(readFileSync("messages/nl.json", "utf8"));
const en = JSON.parse(readFileSync("messages/en.json", "utf8"));
const productenSource = readFileSync("app/[locale]/producten/page.tsx", "utf8");

function strings(value: unknown, path = ""): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, i) => strings(item, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
      strings(item, path ? `${path}.${key}` : key)
    );
  }
  return [];
}

const locales = [
  ["nl", nl],
  ["en", en],
] as const;

test("producten: geen enkel bedrag — zakelijke proposities en dagtochten staan op offerte", () => {
  // Ook de dagtochtprijs hoort hier niet: ADR-012 toont dat de Keukenhof-tocht van
  // EUR 349 alleen als halve dag rendeert, terwijl het programma een volle dag beschrijft.
  for (const [locale, messages] of locales) {
    for (const [path, text] of strings(messages.producten, "producten")) {
      assert.doesNotMatch(text, /€/, `${locale}: bedrag op ${path}: "${text}"`);
    }
  }
});

test("producten en zakelijk: geen pakketprijzen, ritcredits, volumekorting of onbeperkte ritten", () => {
  const forbidden: Array<[string, RegExp]> = [
    ["referentieprijs €79", /€\s?79\b/],
    ["ritcredits", /ritcredit|ride credit/i],
    ["volumekorting", /volumekorting|volume discount/i],
    ["onbeperkt", /onbeperkt|unlimited/i],
    ["shuttle", /shuttle/i],
    ["rittenkaart", /rittenkaart|ride pass/i],
  ];
  for (const [locale, messages] of locales) {
    const copy = [
      ...strings(messages.producten, "producten"),
      ...strings(messages.zakelijk, "zakelijk"),
      ["seo.productenDesc", messages.seo.productenDesc] as [string, string],
    ];
    for (const [path, text] of copy) {
      for (const [label, pattern] of forbidden) {
        assert.doesNotMatch(text, pattern, `${locale}: "${label}" in ${path}`);
      }
    }
  }
});

test("zakelijk: een vertrouwde chauffeur waar mogelijk, nooit een onvoorwaardelijke vaste chauffeur", () => {
  for (const [locale, messages] of locales) {
    for (const [path, text] of strings(messages.zakelijk, "zakelijk")) {
      assert.doesNotMatch(text, /vaste chauffeur(?! waar)|dedicated driver/i, `${locale}: ${path}`);
    }
  }
});

test("producten: herostatistiek komt uit i18n en bevat geen prijzen", () => {
  assert.doesNotMatch(productenSource, /HERO_STAT_NUMS/);
  assert.doesNotMatch(productenSource, /€/);
  for (const [locale, messages] of locales) {
    const labels = messages.producten.heroStats as string[];
    const values = messages.producten.heroStatValues as string[];
    assert.equal(values.length, labels.length, `${locale}: herowaarden en -labels lopen uit de pas`);
  }
});

test("producten: de vergelijking met los boeken claimt geen prijsvoordeel", () => {
  for (const [locale, messages] of locales) {
    const rows = strings(messages.producten.mTblRows).map(([, text]) => text);
    for (const text of rows) {
      assert.doesNotMatch(text, /\d/, `${locale}: getal in de vergelijkingstabel: "${text}"`);
    }
  }
});
