import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  addMonths,
  dateSelectable,
  heroDateOptions,
  heroTimeOptions,
  hourSelectable,
  isoAddDays,
  monthGrid,
  quartersOf,
  upcomingTimes,
  withCurrent,
} from "./hero-pickers";

test("datumlijst: vanaf vandaag, kalenderdagen, ook over maand- en jaargrens", () => {
  const d = heroDateOptions("2026-12-30", 4);
  assert.deepEqual(d, ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(heroDateOptions("2026-10-01").length, 120);
  assert.ok(heroDateOptions("2026-10-01").includes("2026-11-12"));
  // Zomer→wintertijd (25-10-2026) verschuift geen dag.
  assert.deepEqual(heroDateOptions("2026-10-24", 3), ["2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.deepEqual(heroDateOptions("ongeldig"), []);
});

test("tijdlijst: kwartieren van 00:00 tot 23:45", () => {
  const t = heroTimeOptions();
  assert.equal(t.length, 96);
  assert.equal(t[0], "00:00");
  assert.equal(t[57], "14:15");
  assert.equal(t.at(-1), "23:45");
});

test("een afwijkende bestaande waarde blijft kiesbaar", () => {
  assert.deepEqual(withCurrent(["08:00", "08:15"], "08:10"), ["08:00", "08:10", "08:15"]);
  assert.deepEqual(withCurrent(["08:00"], ""), ["08:00"]);
});

test("desktop-zin gebruikt eigen kiezers, de mobiele sheet houdt native pickers", () => {
  const inline = readFileSync("components/booking-sentence/InlineDetails.tsx", "utf8");
  assert.doesNotMatch(inline, /type="date"|type="time"|<select/);
  const sheet = readFileSync("components/booking-sentence/DetailsSheet.tsx", "utf8");
  assert.match(sheet, /type="date"/);
  assert.match(sheet, /type="time"/);
});

test("kalender: maandag eerst, aangevuld tot hele weken", () => {
  const dec = monthGrid("2026-12"); // 1 december 2026 is een dinsdag
  assert.equal(dec[0], null);
  assert.equal(dec[1], "2026-12-01");
  assert.equal(dec.length % 7, 0);
  assert.equal(dec.filter(Boolean).length, 31);
  const feb = monthGrid("2027-02"); // 1 februari 2027 is een maandag
  assert.equal(feb[0], "2027-02-01");
  assert.equal(feb.filter(Boolean).length, 28);
});

test("datum- en maandrekenen over jaargrenzen", () => {
  assert.equal(isoAddDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", -1), "2026-12");
});

test("kiesbare datums: geen verleden, maximaal 120 dagen vooruit", () => {
  assert.equal(dateSelectable("2026-12-04", "2026-12-05"), false);
  assert.equal(dateSelectable("2026-12-05", "2026-12-05"), true);
  assert.equal(dateSelectable(isoAddDays("2026-12-05", 119), "2026-12-05"), true);
  assert.equal(dateSelectable(isoAddDays("2026-12-05", 120), "2026-12-05"), false);
});

test("uur/kwartier: een uur is kiesbaar zolang één kwartier dat is", () => {
  assert.deepEqual(quartersOf(7), ["07:00", "07:15", "07:30", "07:45"]);
  const after1430 = (t: string) => t > "14:30";
  assert.equal(hourSelectable(13, after1430), false);
  assert.equal(hourSelectable(14, after1430), true);
  assert.equal(hourSelectable(15, after1430), true);
});

const TIMES = ["08:00", "12:00", "16:00"];
const after12 = (_d: string, t: string) => t > "12:00";

test("upcomingTimes: vandaag alleen toekomstige tijden", () => {
  assert.deepEqual(upcomingTimes("2026-12-05", "2026-12-05", TIMES, after12), ["16:00"]);
});

test("upcomingTimes: andere dagen ongewijzigd", () => {
  assert.deepEqual(upcomingTimes("2026-12-06", "2026-12-05", TIMES, after12), TIMES);
});

test("upcomingTimes: zonder datum of vóór mount (today leeg) de volle lijst", () => {
  assert.deepEqual(upcomingTimes("", "2026-12-05", TIMES, after12), TIMES);
  assert.deepEqual(upcomingTimes("2026-12-05", "", TIMES, after12), TIMES);
});
