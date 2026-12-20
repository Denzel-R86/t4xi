import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Broncode-lock PR 2.1 (masterplan §6): gedrag dat zonder browser niet te testen is.
const src = readFileSync("components/booking-sentence/SentencePattern.tsx", "utf8");
// Immersive Hero 3.0: de boekingslogica staat sinds 20-12-2026 in één gedeelde hook.
const hook = readFileSync("components/booking-sentence/useSentenceBooking.ts", "utf8");
const css = readFileSync("components/booking-sentence/booking-sentence.css", "utf8");
const patterns = readFileSync("components/horizon/patterns.tsx", "utf8");

test("patterns.tsx blijft SentencePattern exporteren", () => {
  assert.match(patterns, /export \{ SentencePattern \} from "@\/components\/booking-sentence\/SentencePattern";/);
});

test("§6.2: passagiers gaan mee in de quote en in de rit-sleutel van de reveal-scroll", () => {
  assert.match(hook, /useRouteQuote\(pickup, dropoff, \{[^}]*\bpassengers\b[^}]*ready: quoteReady \}\)/);
  assert.match(hook, /requestedRide\.current = \{[^}]*\bpassengers \}/);
});

test("§6.3/6.4: JourneyLine via journeyStateFor/journeyTransition; prijs pas na de reis", () => {
  assert.match(hook, /journeyStateFor\(quote, pickup, dropoff\)/);
  assert.match(hook, /journeyTransition\(drawn, restState, \{ reducedMotion: !animateJourney \}\)/);
  assert.match(hook, /quote\.status === "ready" && showPrice/);
});

test("§6.6: prijsregel blijft aria-live polite", () => {
  assert.match(src, /aria-live="polite"/);
});

test("§6.1: dimmen via :has() naar ink 65% (4,63:1 op fog), alleen ≥ 768px", () => {
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]*\.hz-sentence:has\(\.hz-focus:focus-within\) \.hz-sentence-text \{ color: rgb\(31 39 48 \/ 0\.65\); \}/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /0\.55/);
});

test("PR 2.3: de zin geeft passagiers via de handoff mee (geen query-string meer)", () => {
  assert.match(hook, /writeHandoff\(\{[^}]*persons: passengers,[^}]*\}\)/);
  assert.doesNotMatch(hook, /&persons=/);
  // Publieke deep-links met ?persons= blijven op /boeken werken.
  const page = readFileSync("app/[locale]/boeken/page.tsx", "utf8");
  assert.match(page, /query\?\.persons/);
});

test("PR 2.6b: een open sheet telt als invoer voor H-1 (geen reveal-scroll onder de sheet)", () => {
  assert.match(hook, /Boolean\(active\?\.closest\("dialog\[open\]"\)\) \|\|\s*isTextEntry\(/);
});

test("PR 2.6b: de detail-sheet schrijft pas bij Bevestigen in de zin (concept, geen live-waarden)", () => {
  const sheet = readFileSync("components/booking-sentence/DetailsSheet.tsx", "utf8");
  assert.match(sheet, /onCommit\(draft\);\s*dialogRef\.current\?\.close\(\);/);
  assert.equal((sheet.match(/onCommit\(/g) ?? []).length, 1, "alleen de bevestigknop roept onCommit aan");
});
