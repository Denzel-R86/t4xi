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

// Op /producten staan event- en dagtochtbedragen alleen als prijsindicatie met
// voorwaarden (herberekend 2026-12-02 vanuit de eigenaarsgrondslag). Elke prijs per rit voor
// membership en rittenkaart komt live uit loadRateCard(), nooit uit i18n.
test("producten: geen hardgecodeerde prijs per rit, bundel- of maandprijs", () => {
  for (const [locale, messages] of locales) {
    for (const [path, text] of strings(messages.producten, "producten")) {
      if (!text.includes("€")) continue;
      if (/^producten\.events\[\d+\]\.price$/.test(path) || path === "producten.teaser.p4Van") {
        // Event- en dagtochtbedragen zijn altijd een indicatie met voorwaarden.
        assert.match(text, /Indicati|indicati/, `${locale}: ${path} is geen indicatie: "${text}"`);
        continue;
      }
      assert.equal(path, "producten.routeVoorbeeld", `${locale}: bedrag op ${path}: "${text}"`);
      assert.doesNotMatch(text, /\d/, `${locale}: routeVoorbeeld bevat een vast getal`);
      assert.match(text, /\{price\}/);
    }
    for (const tier of [...messages.producten.mTiers, ...messages.producten.zTiers]) {
      assert.doesNotMatch(String(tier.price), /\d/, `${locale}: vast bedrag in tier ${tier.name}`);
    }
  }
});

test("producten: het routevoorbeeld komt uit de live rate card", () => {
  assert.match(productenSource, /loadRateCard\(\)/);
  assert.match(productenSource, /findRouteExample\(/);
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

test("dagtochten: elke geprijsde route noemt de verblijfsduur waarop de indicatie is gebaseerd", async () => {
  const { getRoutes } = await import("@/lib/dagtochten");
  for (const route of getRoutes("nl")) {
    if (route.onAanvraag || !route.price.includes("€")) continue;
    assert.ok(typeof route.stayHours === "number" && route.stayHours > 0, route.slug);
  }
  for (const messages of [nl, en]) {
    assert.match(messages.routes.heleAuto, /\{uren\}/);
    assert.match(messages.routes.heleAuto, /\{extra\}/);
  }
});

test("producten: geen oude onrendabele eventbedragen", () => {
  for (const [locale, messages] of locales) {
    const all = strings(messages.producten, "producten").map(([, t]) => t).join(" ");
    assert.doesNotMatch(all, /€299 per dag|€349 all-in|€299 per day/, locale);
  }
});

test("producten en zakelijk: betaling, vluchtbewaking en voorrang conform de commerciële afspraken (02-12)", () => {
  // Nieuwe zakelijke klant betaalt vooraf; op rekening pas na goedkeuring;
  // verzamelfactuur alleen op afspraak; geen geautomatiseerde vluchtbewaking
  // claimen; capaciteit per aanvraag, dus geen voorrang beloven.
  const forbidden: Array<[string, RegExp]> = [
    ["geen vooruitbetaling", /geen vooruitbetaling|no (advance|upfront) payment/i],
    // Vluchtstatus volgen mag (Schiphol-koppeling live, 03-12); geautomatiseerde
    // bewaking niet, zolang de geplande monitor niet draait.
    ["vluchtmonitoring", /vluchtmonitoring|flight monitoring|automatisch.*vlucht|automatic.*flight/i],
    ["voorrang", /voorrang|prioriteit|priority/i],
    ["verzamelfactuur zonder afspraak", /^(Of op één verzamelfactuur|Or on one consolidated invoice)$/],
  ];
  for (const [locale, messages] of locales) {
    for (const [path, text] of [...strings(messages.producten, "producten"), ...strings(messages.zakelijk, "zakelijk")]) {
      for (const [label, pattern] of forbidden) {
        assert.doesNotMatch(text, pattern, `${locale}: "${label}" in ${path}`);
      }
    }
  }
});
