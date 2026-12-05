import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { heroDateOptions, heroTimeOptions, upcomingTimes, withCurrent } from "./hero-pickers";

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

test("desktop-zin gebruikt keuzelijsten, de mobiele sheet houdt native pickers", () => {
  const src = readFileSync("components/booking-sentence/DetailsSheet.tsx", "utf8");
  const inline = src.slice(src.indexOf("export function InlineDetails"), src.indexOf("function Blank"));
  assert.doesNotMatch(inline, /type="date"|type="time"/);
  assert.match(inline, /heroDateOptions\(/);
  assert.match(inline, /heroTimeOptions\(/);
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
