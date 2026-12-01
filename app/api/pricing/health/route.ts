import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_STALE_AFTER_DAYS,
  evaluateDistanceTariffHealth,
} from "@/lib/pricing/distance-tariff-health";
import { safeErrorCode, withOneRetry } from "@/lib/pricing/health-retry";

/**
 * GET /api/pricing/health
 *
 * Dagelijkse controle op het afstand-tarief (2026-11-19). Leest uitsluitend
 * TELLINGEN uit `pricing_quote_logs` (geen adressen, geen payloads) en geeft
 * 503 bij een vermoedelijke storing, zodat de geplande GitHub-workflow faalt
 * en GitHub de eigenaar mailt. Zie lib/pricing/distance-tariff-health.ts.
 *
 * Niet publiek: vereist PRICING_HEALTH_SECRET in `x-health-secret` of
 * `Authorization: Bearer <secret>`. Server-only service-role client.
 * Schrijft niets.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function providedSecret(request: Request): string {
  const header = request.headers.get("x-health-secret");
  if (header) return header.trim();
  const auth = request.headers.get("authorization") ?? "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

function secretsMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

async function count(
  query: PromiseLike<{ count: number | null; error: unknown }>
): Promise<number> {
  const { count: n, error } = await query;
  if (error) throw error;
  return n ?? 0;
}

const RETRY_DELAY_MS = 300;

type HealthCounts = {
  successesInWindow: number;
  routingFailuresInWindow: number;
  missesInStalePeriod: number;
  lastSuccessAt: Date | null;
};

/**
 * Eén meting: vijf leesvragen tegelijk. Gooit bij de eerste fout.
 */
async function measure(supabase: SupabaseClient, now: Date): Promise<HealthCounts> {
  const windowStart = new Date(now.getTime() - WINDOW_MS).toISOString();
  const staleStart = new Date(now.getTime() - DEFAULT_STALE_AFTER_DAYS * DAY_MS).toISOString();
  const logs = () => supabase.from("pricing_quote_logs").select("id", { count: "exact", head: true });

  // Missers = aanvragen die een afstandsprijs nodig hadden en er geen kregen.
  // `outside_service_area` / `beyond_max_approach` tellen bewust NIET mee:
  // dat is beleid, geen storing.
  const [successesInWindow, routingFailuresInWindow, unresolvedMisses, routingMisses, last] = await Promise.all([
    count(logs().gte("created_at", windowStart).eq("price_source", "distance_tariff").is("error_code", null)),
    count(logs().gte("created_at", windowStart).like("error_code", "routing_unavailable:%")),
    count(logs().gte("created_at", staleStart).in("error_code", ["unknown_location", "route_not_fixed"])),
    count(logs().gte("created_at", staleStart).like("error_code", "routing_unavailable:%")),
    supabase
      .from("pricing_quote_logs")
      .select("created_at")
      .eq("price_source", "distance_tariff")
      .is("error_code", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (last.error) throw last.error;

  return {
    successesInWindow,
    routingFailuresInWindow,
    missesInStalePeriod: unresolvedMisses + routingMisses,
    lastSuccessAt: last.data?.created_at ? new Date(last.data.created_at as string) : null,
  };
}

export async function GET(request: Request) {
  const secret = (process.env.PRICING_HEALTH_SECRET ?? "").trim();
  if (!secret) {
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  if (!secretsMatch(providedSecret(request), secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const supabase = serviceRoleClient();
  if (!supabase) {
    return NextResponse.json({ ok: false, error: "no_service_role_client" }, { status: 503 });
  }

  const now = new Date();

  // Eén herhaling (2026-12-01): Supabase weigert af en toe één van de vijf
  // gelijktijdige vragen met 401 PGRST303, waardoor de dagelijkse controle
  // vals alarm gaf terwijl het afstand-tarief gezond was. Een tweede
  // mislukking blijft een 503, nu met de foutcode erbij.
  const result = await withOneRetry(() => measure(supabase, now), RETRY_DELAY_MS);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: "query_failed", code: safeErrorCode(result.error), attempts: result.attempts },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }
  const { attempts } = result;

  const { successesInWindow, routingFailuresInWindow, missesInStalePeriod, lastSuccessAt } = result.value;
  const health = evaluateDistanceTariffHealth(
    { successesInWindow, routingFailuresInWindow, missesInStalePeriod, lastSuccessAt },
    { now }
  );

  return NextResponse.json(
    {
      ok: health.status !== "unhealthy",
      health,
      counts: { successesInWindow, routingFailuresInWindow, missesInStalePeriod },
      lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
      checkedAt: now.toISOString(),
      attempts,
    },
    { status: health.status === "unhealthy" ? 503 : 200, headers: { "cache-control": "no-store" } }
  );
}
