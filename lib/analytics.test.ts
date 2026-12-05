import assert from "node:assert/strict";
import test from "node:test";
import { track } from "./analytics";

type TestWindow = {
  __t4xiStatisticsConsent?: boolean;
  plausible?: (event: string, options?: unknown) => void;
  dataLayer?: Array<Record<string, unknown>>;
};

function withWindow(windowValue: TestWindow, run: () => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: windowValue });
  try {
    run();
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("analytics-events blijven uit zonder keuze of zonder statistiektoestemming", () => {
  for (const consent of [undefined, false]) {
    const dataLayer: Array<Record<string, unknown>> = [];
    let plausibleCalls = 0;
    withWindow(
      {
        __t4xiStatisticsConsent: consent,
        dataLayer,
        plausible: () => { plausibleCalls += 1; },
      },
      () => track("quote_requested"),
    );
    assert.deepEqual(dataLayer, []);
    assert.equal(plausibleCalls, 0);
  }
});

test("analytics-events worden uitsluitend met actuele statistiektoestemming verstuurd", () => {
  const dataLayer: Array<Record<string, unknown>> = [];
  const windowValue: TestWindow = { __t4xiStatisticsConsent: true, dataLayer };
  withWindow(windowValue, () => {
    track("quote_shown", { airport: true });
    windowValue.__t4xiStatisticsConsent = false;
    track("booking_started");
  });
  assert.deepEqual(dataLayer, [{ event: "quote_shown", airport: true }]);
});

test("intrekken blokkeert ook een reeds aanwezige Plausible-provider", () => {
  const events: string[] = [];
  const windowValue: TestWindow = {
    __t4xiStatisticsConsent: true,
    plausible: (event) => events.push(event),
  };
  withWindow(windowValue, () => {
    track("quote_requested");
    windowValue.__t4xiStatisticsConsent = false;
    track("booking_submitted");
  });
  assert.deepEqual(events, ["quote_requested"]);
});

// ── GA4 rechtstreeks via gtag (2026-11-21) ──────────────────────────────────
// Empirisch vastgesteld: zonder GTM bereikt een los `{ event }`-object in de
// dataLayer GA4 niet. Met een geladen gtag moet track() dus `gtag('event', …)`
// aanroepen en géén object meer in de dataLayer zetten.

type GtagWindow = TestWindow & { gtag?: (...args: unknown[]) => void };

test("met gtag aanwezig gaat een event via gtag('event'), niet als dataLayer-object", () => {
  const calls: unknown[][] = [];
  const dataLayer: Array<Record<string, unknown>> = [];
  const windowValue: GtagWindow = {
    __t4xiStatisticsConsent: true,
    dataLayer,
    gtag: (...args: unknown[]) => { calls.push(args); },
  };
  withWindow(windowValue, () => track("quote_shown", { airport: true, stops: 0 }));
  assert.deepEqual(calls, [["event", "quote_shown", { airport: true, stops: 0 }]]);
  assert.deepEqual(dataLayer, []);
});

test("gtag-events blijven uit zonder of na intrekking van statistiektoestemming", () => {
  const calls: unknown[][] = [];
  const windowValue: GtagWindow = {
    __t4xiStatisticsConsent: false,
    gtag: (...args: unknown[]) => { calls.push(args); },
  };
  withWindow(windowValue, () => {
    track("booking_started");
    windowValue.__t4xiStatisticsConsent = undefined;
    track("booking_submitted");
  });
  assert.deepEqual(calls, []);
});

test("een gtag die gooit breekt de gebruikersflow nooit", () => {
  const windowValue: GtagWindow = {
    __t4xiStatisticsConsent: true,
    gtag: () => { throw new Error("gtag kapot"); },
  };
  assert.doesNotThrow(() => withWindow(windowValue, () => track("quote_shown")));
});

// ── Funnelmeting (meetplan Fase 6, 2026-11-22) ─────────────────────────────
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { classifyContactHref, pageContextFor, priceKindFor } from "./analytics";

test("pageContextFor: paginacategorie en taal zonder persoonsgegevens", () => {
  assert.deepEqual(pageContextFor("/"), { page_context: "home", lang: "nl" });
  assert.deepEqual(pageContextFor("/en"), { page_context: "home", lang: "en" });
  assert.deepEqual(pageContextFor("/tarieven"), { page_context: "tarieven", lang: "nl" });
  assert.deepEqual(pageContextFor("/en/boeken"), { page_context: "boeken", lang: "en" });
  assert.deepEqual(pageContextFor("/contact"), { page_context: "contact", lang: "nl" });
  assert.deepEqual(pageContextFor("/zakelijk-vervoer"), { page_context: "zakelijk", lang: "nl" });
  assert.deepEqual(pageContextFor("/taxi-almere-schiphol"), { page_context: "landingspagina", lang: "nl" });
  assert.deepEqual(pageContextFor("/over-ons"), { page_context: "overig", lang: "nl" });
});

test("classifyContactHref: alleen het linktype, nooit het nummer", () => {
  assert.equal(classifyContactHref("tel:+31634744522"), "phone_click");
  assert.equal(classifyContactHref("https://wa.me/31634744522?text=hoi"), "whatsapp_click");
  assert.equal(classifyContactHref("https://api.whatsapp.com/send?phone=31"), "whatsapp_click");
  assert.equal(classifyContactHref("whatsapp://send?phone=31"), "whatsapp_click");
  assert.equal(classifyContactHref("https://g.page/r/abc/review"), "review_click");
  assert.equal(classifyContactHref("https://search.google.com/local/writereview?placeid=x"), "review_click");
  assert.equal(classifyContactHref("mailto:booking@t4xi.nl"), null);
  assert.equal(classifyContactHref("/boeken"), null);
  assert.equal(classifyContactHref("https://example.com/wa.me/"), null);
  assert.equal(classifyContactHref(null), null);
});

test("priceKindFor vertaalt de bron naar een categorie", () => {
  assert.equal(priceKindFor("fixed_route_prices", false), "vaste_route");
  assert.equal(priceKindFor("distance_tariff", false), "afstand");
  assert.equal(priceKindFor("distance_tariff", true), "op_aanvraag");
  assert.equal(priceKindFor(undefined, false), "onbekend");
});

test("track voegt page_context en lang toe als er een locatie is", () => {
  const calls: unknown[][] = [];
  const w = {
    __t4xiStatisticsConsent: true,
    location: { pathname: "/en/tarieven" },
    gtag: (...args: unknown[]) => { calls.push(args); },
  };
  withWindow(w as TestWindow, () => track("quote_shown", { airport: false }));
  assert.deepEqual(calls, [["event", "quote_shown", { page_context: "tarieven", lang: "en", airport: false }]]);
});

test("geen enkel track()-event in de code geeft persoonsgegevens mee", () => {
  const forbidden = /\b(pickup|dropoff|address|adres|postcode|email|phone|telefoon|naam|name|flight|vlucht|bookingId|bookingRef|quoteId|date|time|message)\s*:/i;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) files.push(p);
    }
  };
  walk("components");
  let checked = 0;
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/\btrack\(\s*"[a-z_]+"\s*(?:,\s*\{([\s\S]*?)\})?\s*\)/g)) {
      checked += 1;
      assert.doesNotMatch(m[1] ?? "", forbidden, `${file}: ${m[0].slice(0, 120)}`);
    }
  }
  assert.ok(checked >= 4, `verwacht minstens 4 track()-aanroepen, gevonden ${checked}`);
});

// 05-12-2026 (#123): het boekings-id van de betaalterugkeer en Stripe's
// parameters mogen nooit via page_location/page_path naar GA4.
test("analytics-URL's zonder betaling, payment_intent, client secret en redirect_status", async () => {
  const { analyticsSafeLocation, analyticsSafePath } = await import("./analytics");
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const href = `https://www.t4xi.nl/boeken?betaling=${id}&payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_x&redirect_status=succeeded&utm_source=google`;
  const loc = analyticsSafeLocation(href);
  assert.equal(loc, "https://www.t4xi.nl/boeken?utm_source=google");
  assert.equal(analyticsSafeLocation(`https://www.t4xi.nl/boeken?betaling=${id}`), "https://www.t4xi.nl/boeken");
  assert.equal(analyticsSafePath("/boeken", new URLSearchParams(`betaling=${id}&redirect_status=failed`)), "/boeken");
  assert.equal(analyticsSafePath("/tarieven", new URLSearchParams("van=Almere")), "/tarieven?van=Almere");
  assert.equal(analyticsSafePath("/", null), "/");
  assert.doesNotMatch(loc, new RegExp(id));
  const { analyticsSafeReferrer } = await import("./analytics");
  assert.deepEqual(analyticsSafeReferrer(href), { page_referrer: "https://www.t4xi.nl/boeken?utm_source=google" });
  assert.deepEqual(analyticsSafeReferrer(""), {});
});

test("Trackers stuurt page_location en page_path alleen opgeschoond naar GA4", () => {
  const src = readFileSync("components/consent/Trackers.tsx", "utf8");
  assert.match(src, /page_location: analyticsSafeLocation\(window\.location\.href\)/);
  assert.match(src, /const page_path = analyticsSafePath\(pathname,/);
  assert.match(src, /window\.gtag\("event", "page_view", \{\s*page_path,\s*page_location: `\$\{window\.location\.origin\}\$\{page_path\}`,\s*\.\.\.analyticsSafeReferrer\(document\.referrer\),\s*\}\)/);
  // GA4-config, eigen page_view en (sinds de conversie-PR) de Ads-config
  assert.equal((src.match(/\.\.\.analyticsSafeReferrer\(document\.referrer\)/g) ?? []).length, 3);
  assert.doesNotMatch(src, /searchParams\.toString\(\)\}` : pathname/);
});
