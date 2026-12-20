import { getAppEnv, type EnvLike } from "@/lib/config/environment";

/**
 * Feature flag voor de homepage-hero (Immersive Hero 3.0, 20-12-2026).
 *
 *   classic   — de bestaande Horizon-hero (fallback, ongewijzigd);
 *   immersive — de passagiersblik door het zijraam (components/hero/).
 *
 * Beslisvolgorde (server-side, nooit in de browser):
 *   1. `HERO_VARIANT` = "classic" | "immersive" wint altijd (rollback = "classic");
 *   2. anders: productie → classic, elke andere omgeving (preview, staging,
 *      lokaal) → immersive.
 *
 * Zo verandert een merge van deze code NIETS op productie zolang de eigenaar
 * de flag daar niet expliciet op "immersive" zet; previews tonen de nieuwe hero.
 */
export type HeroVariant = "classic" | "immersive";

export function resolveHeroVariant(env: EnvLike = process.env): HeroVariant {
  const explicit = (env.HERO_VARIANT ?? "").trim().toLowerCase();
  if (explicit === "classic" || explicit === "immersive") return explicit;
  return getAppEnv(env) === "production" ? "classic" : "immersive";
}
