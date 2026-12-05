import assert from "node:assert/strict";
import { test } from "node:test";
import { conversionIdFor, CONVERSION_ID_PREFIX } from "@/lib/payments/conversion-id";

const A = "0f8fad5b-d9cb-469f-a165-70867728950e";
const B = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

test("conversie-ID: stabiel, uniek per boeking, binnen de limiet van Google Ads", () => {
  assert.equal(conversionIdFor(A), conversionIdFor(A));
  assert.equal(conversionIdFor(A.toUpperCase()), conversionIdFor(A));
  assert.notEqual(conversionIdFor(A), conversionIdFor(B));
  assert.match(conversionIdFor(A), /^t4x-[0-9a-f]{32}$/);
  assert.ok(conversionIdFor(A).length <= 64);
  assert.ok(conversionIdFor(A).startsWith(CONVERSION_ID_PREFIX));
});

test("conversie-ID: lekt het boekings-id niet", () => {
  const id = conversionIdFor(A);
  for (const part of A.split("-")) assert.ok(!id.includes(part), part);
});
