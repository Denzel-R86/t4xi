import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveHeroVariant } from "./hero-variant";
import { cityFromLabel, HERO_SCENES, sceneForSuggestion } from "./hero-scenes";
import { sunTimesUtc, timeOfDayFor } from "./time-of-day";
import { airports } from "@/lib/pricing/local-locations";
import type { AddressSuggestion } from "@/components/shared/AddressAutocomplete";
import { FORBIDDEN_CLAIMS } from "@/lib/home/editorial-claims";
import nl from "../../messages/nl.json";
import en from "../../messages/en.json";

// ── Feature flag ────────────────────────────────────────────────────────────
test("flag: productie blijft classic zolang HERO_VARIANT niet expliciet immersive is", () => {
  assert.equal(resolveHeroVariant({ APP_ENV: "production" }), "classic");
  assert.equal(resolveHeroVariant({ VERCEL_ENV: "production", APP_ENV: "production" }), "classic");
  assert.equal(resolveHeroVariant({ APP_ENV: "production", HERO_VARIANT: "immersive" }), "immersive");
});

test("flag: preview, staging en lokaal tonen immersive; HERO_VARIANT=classic is de rollback", () => {
  assert.equal(resolveHeroVariant({ VERCEL_ENV: "preview" }), "immersive");
  assert.equal(resolveHeroVariant({ APP_ENV: "staging" }), "immersive");
  assert.equal(resolveHeroVariant({ APP_ENV: "development" }), "immersive");
  assert.equal(resolveHeroVariant({ VERCEL_ENV: "preview", HERO_VARIANT: " Classic " }), "classic");
  assert.equal(resolveHeroVariant({ APP_ENV: "production", HERO_VARIANT: "onzin" }), "classic");
});

// ── Scènes ──────────────────────────────────────────────────────────────────
const local = (iata: string): AddressSuggestion => {
  const loc = airports.find((a) => a.iata === iata)!;
  return { id: loc.id, label: loc.name, source: "local", location: loc };
};

test("scène: luchthavens via IATA uit de gestructureerde locatie", () => {
  assert.equal(sceneForSuggestion(local("AMS")), "schiphol");
  assert.equal(sceneForSuggestion(local("EIN")), "eindhoven-airport");
  assert.equal(sceneForSuggestion(local("RTM")), "rotterdam-airport");
  assert.equal(sceneForSuggestion(local("DUS")), "neutral", "onbekende luchthaven → neutraal");
});

test("scène: steden uit een PDOK-label; onbekend → neutraal; vrije tekst → geen wissel", () => {
  const pdok = (label: string): AddressSuggestion => ({ id: label, label, source: "pdok" });
  assert.equal(sceneForSuggestion(pdok("Damrak 1, 1012LG Amsterdam")), "amsterdam");
  assert.equal(sceneForSuggestion(pdok("Coolsingel 40, 3011 AD Rotterdam")), "rotterdam");
  assert.equal(sceneForSuggestion(pdok("Lange Voorhout 1, 2514EA 's-Gravenhage")), "den-haag");
  assert.equal(sceneForSuggestion(pdok("Grote Markt 1, 1315JG Almere")), "almere");
  assert.equal(sceneForSuggestion(pdok("Markt 1, 5211JV 's-Hertogenbosch")), "neutral");
  assert.equal(sceneForSuggestion(pdok("Champs-Élysées 1, Paris, France")), "neutral");
  assert.equal(sceneForSuggestion({ id: "x", label: "Amsterdam", source: "free" }), null);
  assert.equal(sceneForSuggestion(null), null);
  assert.equal(cityFromLabel("Zonder komma"), null);
});

test("scène: elke scène valt terug op een bestaande scène; alleen Schiphol heeft al een foto", () => {
  for (const s of Object.values(HERO_SCENES)) {
    assert.ok(HERO_SCENES[s.fallback], s.id);
    assert.equal(s.desktopPoster === null, s.mobilePoster === null, `${s.id}: desktop en mobiel samen`);
  }
});

test("scène raakt de prijs niet: de hero-scènes komen niet voor in de prijs-/boekingsketen", () => {
  const hook = readFileSync("components/booking-sentence/useSentenceBooking.ts", "utf8");
  assert.doesNotMatch(hook, /hero-scenes|sceneFor|timeOfDay/);
  const quote = readFileSync("components/shared/useRouteQuote.ts", "utf8");
  assert.doesNotMatch(quote, /hero-scenes|toChoice|fromChoice/);
  // toChoice/fromChoice gaan nooit naar de handoff of de quote.
  const handoffCall = hook.slice(hook.indexOf("writeHandoff({"), hook.indexOf("quoteId,", hook.indexOf("writeHandoff({")));
  assert.doesNotMatch(handoffCall, /Choice/);
});

// ── Tijd van de dag ─────────────────────────────────────────────────────────
test("tijd: zonder tijd het blauwe uur", () => {
  assert.equal(timeOfDayFor("", ""), "blue-hour");
  assert.equal(timeOfDayFor("2026-12-21", ""), "blue-hour");
});

test("tijd: zon op/onder in Amsterdam klopt binnen ±10 min (21-06 en 21-12)", () => {
  const june = sunTimesUtc("2026-06-21")!;
  // Amsterdam 21-06: op ≈ 05:18, onder ≈ 22:06 (CEST, UTC+2).
  assert.ok(Math.abs(june.rise + 120 - (5 * 60 + 18)) <= 10, `rise ${june.rise}`);
  assert.ok(Math.abs(june.set + 120 - (22 * 60 + 6)) <= 10, `set ${june.set}`);
  const dec = sunTimesUtc("2026-12-21")!;
  // 21-12: op ≈ 08:48, onder ≈ 16:29 (CET, UTC+1).
  assert.ok(Math.abs(dec.rise + 60 - (8 * 60 + 48)) <= 10, `rise ${dec.rise}`);
  assert.ok(Math.abs(dec.set + 60 - (16 * 60 + 29)) <= 10, `set ${dec.set}`);
});

test("tijd: winter- en zomervensters volgen de zon", () => {
  assert.equal(timeOfDayFor("2026-12-21", "08:30"), "dawn");
  assert.equal(timeOfDayFor("2026-12-21", "12:00"), "day");
  assert.equal(timeOfDayFor("2026-12-21", "16:00"), "golden");
  assert.equal(timeOfDayFor("2026-12-21", "19:00"), "night");
  assert.equal(timeOfDayFor("2026-06-21", "05:30"), "dawn");
  assert.equal(timeOfDayFor("2026-06-21", "21:30"), "golden");
  assert.equal(timeOfDayFor("2026-06-21", "23:30"), "night");
  assert.equal(timeOfDayFor("2026-06-21", "03:00"), "night");
});

// ── Copy: alleen feitelijke, bestaande diensten ──────────────────────────────
test("copy: hero3 bevat geen verboden claims, cijfers, reviews of garanties (nl + en)", () => {
  for (const [locale, messages] of [["nl", nl], ["en", en]] as const) {
    const text = Object.values(messages.hero3).join(" \n ");
    for (const re of FORBIDDEN_CLAIMS) assert.doesNotMatch(text, re, `${locale}: ${re}`);
    // Merk- en modelnamen (T4XI, Lynk & Co 01) zijn geen cijferclaims.
    assert.doesNotMatch(text.replace(/T4XI|Lynk & Co 01/g, ""), /\d/, `${locale}: geen cijfers (klantaantallen, prijzen, scores)`);
    assert.doesNotMatch(text, /review|recensie|sterren|stars|garantie|guarantee|gecertificeerd|certified/i, locale);
    // De vloot is niet volledig elektrisch (Lynk & Co 01 = plug-in hybride).
    assert.doesNotMatch(text, /(volledig |100\s*% ?)elektrische vloot|(fully |all[- ])electric fleet|emissievrij|zero[- ]emission/i, locale);
  }
  assert.deepEqual(Object.keys(nl.hero3).sort(), Object.keys(en.hero3).sort(), "nl en en hebben dezelfde sleutels");
});
