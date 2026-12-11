import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trackersAllowedIn } from "@/lib/consent/config";

test("trackers alleen buiten Vercel Preview/Development", () => {
  assert.equal(trackersAllowedIn("preview"), false);
  assert.equal(trackersAllowedIn("development"), false);
  assert.equal(trackersAllowedIn(" Preview "), false);
  assert.equal(trackersAllowedIn("staging"), false); // onbekende waarde: dicht
  assert.equal(trackersAllowedIn("prod"), false);
  assert.equal(trackersAllowedIn("production"), true);
  assert.equal(trackersAllowedIn(undefined), true); // lokaal/CI: geen Vercel
  assert.equal(trackersAllowedIn(""), true);
});

test("elk tracker-ID loopt via de omgevingspoort (letterlijke env-naam voor build-inlining)", () => {
  const src = readFileSync("lib/consent/config.ts", "utf8");
  assert.match(src, /trackersAllowedIn\(process\.env\.NEXT_PUBLIC_VERCEL_ENV\)/);
  assert.match(src, /function readValidated[^{]*\{\s*if \(!TRACKERS_ALLOWED\) return null;/);
  for (const id of ["gaMeasurementId", "googleAdsId", "metaPixelId"]) {
    assert.match(src, new RegExp(`export const ${id} = readValidated\\(`));
  }
});
