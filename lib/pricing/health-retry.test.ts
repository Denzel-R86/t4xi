/** GET /api/pricing/health: één herhaling bij een databasefout, foutcode zichtbaar (2026-12-01). */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GET } from "@/app/api/pricing/health/route";
import { safeErrorCode, withOneRetry } from "@/lib/pricing/health-retry";

test("withOneRetry: slaagt meteen → 1 poging", async () => {
  let calls = 0;
  const r = await withOneRetry(async () => ++calls, 0);
  assert.deepEqual(r, { ok: true, value: 1, attempts: 1 });
});

test("withOneRetry: eerste fout, tweede goed → 2 pogingen", async () => {
  let calls = 0;
  const r = await withOneRetry(async () => {
    calls += 1;
    if (calls === 1) throw new Error("tijdelijk");
    return "ok";
  }, 0);
  assert.deepEqual(r, { ok: true, value: "ok", attempts: 2 });
});

test("withOneRetry: twee fouten → laatste fout terug, nooit een derde poging", async () => {
  let calls = 0;
  const r = await withOneRetry(async () => {
    calls += 1;
    throw { code: `E${calls}` };
  }, 0);
  assert.equal(r.ok, false);
  assert.equal(calls, 2);
  if (!r.ok) assert.deepEqual(r.error, { code: "E2" });
});

test("safeErrorCode: alleen korte codes, nooit vrije tekst", () => {
  assert.equal(safeErrorCode({ code: "PGRST303" }), "PGRST303");
  assert.equal(safeErrorCode({ code: "42P01" }), "42P01");
  assert.equal(safeErrorCode({ code: "select * from x where y" }), "unknown");
  assert.equal(safeErrorCode({ code: "" }), "unknown");
  assert.equal(safeErrorCode(new Error("geheim detail")), "unknown");
  assert.equal(safeErrorCode(null), "unknown");
});

// ---- Route met nep-Supabase (geen netwerk) --------------------------------

const realFetch = globalThis.fetch;
const ENV = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "PRICING_HEALTH_SECRET"] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let calls = 0;
let failFirst = 0;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
  process.env.PRICING_HEALTH_SECRET = "test-health-secret";
  calls = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    if (calls <= failFirst) {
      return new Response(JSON.stringify({ code: "PGRST303", message: "JWT claims check failed" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    if ((init?.method ?? "GET") === "HEAD") {
      return new Response(null, { status: 200, headers: { "content-range": "*/2" } });
    }
    return new Response(JSON.stringify([{ created_at: new Date().toISOString() }]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const call = () =>
  GET(new Request("https://www.t4xi.nl/api/pricing/health", { headers: { "x-health-secret": "test-health-secret" } }));

test("route: één geweigerde vraag (PGRST303) → tweede poging, 200 met attempts 2", async () => {
  failFirst = 1;
  const res = await call();
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.attempts, 2);
  assert.equal(body.counts.successesInWindow, 2);
  // Monitoring 2.0 doet negen leesvragen per meting.
  assert.equal(calls, 18, "twee volledige metingen van negen vragen");
});

test("route: blijvende fout → 503 query_failed met code, precies twee pogingen", async () => {
  failFirst = 1000;
  const res = await call();
  const body = await res.json();
  assert.equal(res.status, 503);
  // Monitoring 2.0-foutbody blijft volledig; #113 voegt code en attempts toe.
  assert.equal(body.ok, false);
  assert.equal(body.error, "query_failed");
  assert.equal(body.code, "PGRST303");
  assert.equal(body.attempts, 2);
  assert.equal(body.state, "unhealthy");
  assert.deepEqual(body.health, { status: "unhealthy", reason: "monitoring_failed" });
  assert.equal(calls, 18);
});

test("route: zonder fouten één poging", async () => {
  failFirst = 0;
  const res = await call();
  assert.equal(res.status, 200);
  assert.equal((await res.json()).attempts, 1);
  assert.equal(calls, 9);
});

// ---- Integratie in Monitoring 2.0 (#106): budget en geen herhaling na time-out ----

test("withOneRetry: shouldRetry=false → geen tweede poging en geen wachttijd", async () => {
  let runs = 0;
  const started = Date.now();
  const r = await withOneRetry(async () => { runs += 1; throw new Error("timeout"); }, 300, () => false);
  assert.equal(runs, 1);
  assert.equal(r.ok, false);
  assert.equal(r.attempts, 1);
  assert.ok(Date.now() - started < 200, "zonder herhaling ook geen wachttijd");
});

test("route: beide pogingen delen één querybudget en een time-out wordt niet herhaald", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync("app/api/pricing/health/route.ts", "utf8");
  // De tweede poging krijgt alleen het resterende deel van HEALTH_QUERY_TIMEOUT_MS.
  assert.match(route, /collectDistanceTariffCounts\(supabase, now, Math\.max\(0, remainingMs\(\)\)\)/);
  assert.match(route, /HEALTH_QUERY_TIMEOUT_MS - \(Date\.now\(\) - startedAt\)/);
  // Na een time-out is het budget op: niet herhalen.
  assert.match(route, /!\(error instanceof HealthQueryTimeoutError\)/);
});
