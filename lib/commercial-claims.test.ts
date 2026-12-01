import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Bewaakt de commerciële claimcorrectie van /producten en de zakelijke blokken.
// De proposities (Airport Membership, zakelijke rittenkaart, zakelijk
// vervoersplan, hotel, events) blijven bestaan. Prijzen worden per rit getoond,
// afgeleid van de vaste routeprijs: geen bundel- of maandprijzen die niet uit
// het eigen tarief volgen, geen voordeelclaim tegen een referentieprijs, en
// geen beloften over functionaliteit die er niet is (ritcredits, doorrollen).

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

// Toegestane bedragen op /producten: vanafprijzen PER RIT (afgeleid van de
// goedkoopste vaste routeprijs), en de bestaande event- en dagtochtprijzen die
// ongewijzigd blijven tot het eigenaarsbesluit over de Keukenhof-prijs.
const ALLOWED_PRICE_PATHS = [
  /^producten\.events\[\d+\]\.price$/,
  /^producten\.teaser\.p4Van$/,
  /^producten\.teaser\.p[12]Van$/,
  /^producten\.[mz]Tiers\[\d+\]\.price$/,
];

test("producten: alleen vanafprijzen per rit en de bestaande eventprijzen, geen bundel- of maandprijzen", () => {
  for (const [locale, messages] of locales) {
    for (const [path, text] of strings(messages.producten, "producten")) {
      if (!text.includes("€")) continue;
      assert.ok(ALLOWED_PRICE_PATHS.some((re) => re.test(path)), `${locale}: bedrag op ${path}: "${text}"`);
      if (/^producten\.(teaser\.p[12]Van|[mz]Tiers)/.test(path)) {
        // Een prijs per rit, nooit een bundelprijs voor N ritten of een maandbedrag.
        assert.match(text, /^(Vanaf|From) €50( per (rit|ride))?$/, `${locale}: ${path}: "${text}"`);
      }
    }
    for (const tier of [...messages.producten.mTiers, ...messages.producten.zTiers]) {
      if (String(tier.price).includes("€")) assert.match(tier.per, /^\/(rit|ride)$/, `${locale}: ${tier.name}`);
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
    ["ritten die doorrollen", /rollen .*door|roll over/i],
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
