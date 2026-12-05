import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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

// Op /producten en /dagtochten staat geen enkel vast bedrag in de teksten.
// Membership en rittenkaart: prijs per rit live uit loadRateCard(). Events,
// bruiloften en Nederlandse dagtochten: bedrag uit de centrale duurprijsengine
// (#119), in de tekst alleen via placeholders met het referentie-ophaaladres.
test("producten en dagtochten: geen vast bedrag in de teksten, alleen placeholders", () => {
  for (const [locale, messages] of locales) {
    for (const [path, text] of [...strings(messages.producten, "producten"), ...strings(messages.routes, "routes")]) {
      assert.doesNotMatch(text, /€\s?\d|\d\s?€/, `${locale}: vast bedrag op ${path}: "${text}"`);
    }
    for (const [i, ev] of (messages.producten.events as Array<{ price: string }>).entries()) {
      if (ev.price.includes("{price}")) {
        // Het enginebedrag geldt voor het referentie-ophaaladres: dat staat erbij,
        // en het bedrag wordt geen "vanaf"-belofte voor elk adres.
        assert.match(ev.price, /Amsterdam Centraal/, `${locale}: events[${i}].price zonder referentie-ophaaladres: "${ev.price}"`);
        assert.doesNotMatch(ev.price, /\b(vanaf|from) \{price\}/i, `${locale}: events[${i}].price als vanaf-prijs: "${ev.price}"`);
      }
    }
    assert.match(messages.producten.routeVoorbeeld, /\{price\}/);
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

test("dagtochten: elke geprijsde route noemt de verblijfsduur en het referentie-ophaaladres", async () => {
  const { getRoutes } = await import("@/lib/dagtochten");
  for (const route of getRoutes("nl")) {
    if (!route.bookingDestination) continue;
    assert.ok(typeof route.stayHours === "number" && route.stayHours > 0, route.slug);
  }
  for (const messages of [nl, en]) {
    assert.match(messages.routes.engineHeleAuto, /\{uren\}/);
    assert.match(messages.routes.engineHeleAuto, /\{extra\}/);
    assert.match(messages.routes.engineAuto, /Amsterdam Centraal/);
    assert.match(messages.routes.enginePrijs, /Amsterdam Centraal/);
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
  // verzamelfactuur alleen op afspraak; capaciteit per aanvraag, dus geen
  // voorrang beloven. Vluchtclaims: zie de sitebrede vluchttest hieronder.
  const forbidden: Array<[string, RegExp]> = [
    ["geen vooruitbetaling", /geen vooruitbetaling|no (advance|upfront) payment/i],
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

// ─── Besluiten eigenaar 04-12 ────────────────────────────────────────────────

/** Klantgerichte broncode zonder commentaar (commentaar mag over de monitor gaan). */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}
const NOT_CUSTOMER_FACING = [
  "lib/flight-monitoring/", // de (nog niet geplande) monitor zelf
  "lib/scheduler/",
  "app/api/flights/monitor/",
  "lib/home/editorial-claims.ts", // bevat de verboden patronen als guard
  "lib/security/",
];
function customerSource(): Array<[string, string]> {
  const files = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib"), "scripts/seed-sanity-content.ts"];
  return files
    .filter((f) => !NOT_CUSTOMER_FACING.some((prefix) => f.startsWith(prefix)))
    .map((f) => [
      f,
      readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "") // blokcommentaar
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1") // regelcommentaar
        .replace(/\bfrom\s+"[^"]*"|\bimport\(\s*"[^"]*"\s*\)/g, ""), // modulepaden
    ]);
}

test("vluchtclaims: de chauffeur controleert de vluchtstatus vóór de ophaalrit; geen automatische of continue bewaking", () => {
  // Productie 04-12: de vluchtmonitor heeft nooit gedraaid (geen pg_cron/pg_net,
  // 0 executions). De chauffeur controleert na boeking zelf de vluchtstatus —
  // dat mag en moet duidelijk zijn. "Wij volgen", "automatisch", "continu" niet.
  const forbidden: Array<[string, RegExp]> = [
    ["vluchtmonitoring/-bewaking", /vluchtmonitoring|vluchtbewaking|flight[- ]monitoring/i],
    ["wij volgen uw vlucht", /\b(wij|we) volgen\b[^.]{0,40}\b(vlucht|landing)|volgen wij uw vlucht|landing kunnen volgen/i],
    ["vlucht wordt gevolgd", /vlucht\w*\s+(wordt|worden)\s+(gevolgd|gemonitord|bewaakt)|vluchtstatus gevolgd/i],
    ["we track/monitor", /\bwe (track|monitor|follow)\b|\b(track|monitor)(s|ing)? (your|the|this) (flight|landing)/i],
    ["flight tracked/monitored", /flight (status |times? )?(is |are )?(tracked|monitored)|\b(tracked|monitored) (flight|landing)/i],
    ["automatisch", /automatisch[^.]{0,40}vlucht|vlucht[^.]{0,40}automatisch|automatic[^.]{0,40}flight|flight[^.]{0,40}automatic/i],
    ["continu/realtime", /(continu|realtime|real-time)[^.]{0,30}(vlucht|flight)/i],
  ];
  const corpus: Array<[string, string]> = [
    ...locales.flatMap(([locale, messages]) => strings(messages).map(([p, t]) => [`${locale}:${p}`, t] as [string, string])),
    ...customerSource(),
  ];
  for (const [where, text] of corpus) {
    for (const [label, pattern] of forbidden) {
      const hit = text.match(pattern);
      assert.ok(!hit, `"${label}" in ${where}: "${hit?.[0]}"`);
    }
  }
  // De handmatige controle staat er wél, in boekingsflow, producten en voorwaarden.
  assert.match(nl.booking.vluchtHelpAankomst, /chauffeur controleert/);
  assert.match(en.booking.vluchtHelpAankomst, /driver checks/);
  assert.match(nl.producten.mPerks.join(" "), /chauffeur controleert/);
  assert.match(en.producten.mPerks.join(" "), /driver checks/);
  const voorwaarden = readFileSync("app/[locale]/voorwaarden/page.tsx", "utf8");
  assert.match(voorwaarden, /chauffeur controleert vóór de ophaalrit/);
  assert.match(voorwaarden, /driver checks the current flight status/);
});

test("betaling (02-12): vooraf; op rekening alleen na goedkeuring; maandelijkse verzamelfactuur alleen op afspraak voor goedgekeurde zakelijke klanten", () => {
  const scopes = ["producten", "zakelijk", "businessPage", "diensten", "routezoeker"] as const;
  for (const [locale, messages] of locales) {
    const copy: Array<[string, string]> = [
      ...scopes.flatMap((ns) => strings(messages[ns], ns)),
      ["seo.businessDesc", messages.seo.businessDesc],
    ];
    for (const [path, text] of copy) {
      // 05-12: een (maandelijkse) verzamelfactuur mag alleen genoemd worden
      // samen met "op afspraak" én "goedgekeurde zakelijke klanten".
      if (/verzamelfactuur|consolidated invoice|maandfactu|maandelijkse factu|monthly invoic/i.test(text)) {
        assert.match(text, /op afspraak|by arrangement/i, `${locale}: verzamelfactuur zonder afspraak in ${path}: "${text}"`);
        assert.match(text, /goedgekeurde zakelijke klanten|approved business customers/i, `${locale}: verzamelfactuur zonder goedkeuring in ${path}: "${text}"`);
      }
      assert.doesNotMatch(text, /facturatie achteraf|factuur achteraf|invoic\w* afterwards|invoice afterwards|facturatie op rekening|invoiced billing/i, `${locale}: ${path}: "${text}"`);
      if (/op rekening|on account/i.test(text) && !/question|faqV/.test(path)) {
        assert.match(text, /goedkeuring|approval/i, `${locale}: op rekening zonder goedkeuring in ${path}: "${text}"`);
      }
    }
    for (const ns of ["producten", "zakelijk", "businessPage"] as const) {
      const all = strings(messages[ns]).map(([, t]) => t).join(" ");
      assert.match(all, /betalen vooraf|pay in advance/i, `${locale}: ${ns} noemt de vooruitbetaling niet`);
    }
    // Maandelijkse verzamelfacturatie blijft op afspraak mogelijk (05-12).
    for (const ns of ["producten", "businessPage"] as const) {
      const all = strings(messages[ns]).map(([, t]) => t).join(" ");
      assert.match(all, /maandelijkse verzamelfactuur|monthly consolidated invoice/i, `${locale}: ${ns} noemt de verzamelfactuur op afspraak niet`);
    }
  }
});

test("capaciteit (02-12): per aanvraag bevestigd, nooit gegarandeerd", () => {
  for (const [locale, messages] of locales) {
    for (const ns of ["producten", "zakelijk", "businessPage", "diensten"] as const) {
      for (const [path, text] of strings(messages[ns], ns)) {
        assert.doesNotMatch(text, /24\/7|altijd beschikbaar|gegarandeerd|zekerheid dat|always available|guaranteed|the certainty that/i, `${locale}: ${path}: "${text}"`);
      }
    }
  }
});

test("prijsbron: catalogus en events uitsluitend uit de engine; buitenland op aanvraag", async () => {
  // Besluit eigenaar 04-12: geen permanente tweede prijsbron naast de engine.
  // De tijdelijke indicatiemodule uit #116 is in #119 vervangen door de
  // centrale duurprijsberekening; ze mag niet terugkomen.
  assert.equal(existsSync("lib/producten/prijsindicaties.ts"), false, "tijdelijke indicatiemodule bestaat weer");
  for (const f of ["lib/dagtochten.ts", "app/[locale]/producten/page.tsx", "components/dagtochten/RoutesExplorer.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /€\s?\d/, `vast bedrag in ${f}`);
    assert.doesNotMatch(src, /prijsindicaties|EXTRA_HOUR_PRICE/, `tijdelijke prijsbron in ${f}`);
  }
  assert.match(productenSource, /loadEventPrices\(\)/);
  assert.match(readFileSync("app/[locale]/dagtochten/page.tsx", "utf8"), /loadCatalogPrices\(\)/);
  const { getRoutes, catalogBookingHref } = await import("@/lib/dagtochten");
  for (const route of getRoutes("nl")) {
    if (route.country !== "nl") {
      // Geen terugval naar 9% NL-btw: buitenland pas met de fiscale module.
      assert.equal(route.onAanvraag, true, `${route.slug}: buitenlandse dagtocht met prijs`);
      assert.doesNotMatch(route.price, /\d/, route.slug);
      assert.equal(route.bookingDestination, undefined, `${route.slug}: buitenland direct boekbaar`);
    } else if (route.bookingDestination) {
      assert.equal(route.price, "", `${route.slug}: enginebedrag, geen vaste tekst`);
      assert.match(catalogBookingHref(route) ?? "", /^\/boeken\?product=day_trip&/);
    }
  }
});
