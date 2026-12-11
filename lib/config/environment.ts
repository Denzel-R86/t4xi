/**
 * T4XI omgevings-guard (Sprint 7.5 — FASE C/D, correctieronde)
 * ────────────────────────────────────────────────────────────
 * Twee harde, code-afgedwongen invarianten die PRODUCTIE beschermen:
 *
 *   1. Stripe env/mode-guard — de COMBINATIE van APP_ENV, de server-side
 *      STRIPE_SECRET_KEY (sk_/rk_) en de publishable NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
 *      (pk_) moet consistent zijn:
 *        · development/staging → uitsluitend TEST-sleutels (sk_test_ + pk_test_).
 *        · production          → uitsluitend LIVE-sleutels (sk_live_ + pk_live_).
 *        · secret- en publishable-modus moeten ALTIJD gelijk zijn
 *          (sk_test_+pk_live_ en sk_live_+pk_test_ zijn nooit toegestaan).
 *      Detectie gebeurt PUUR op prefix. Sleutelwaarden komen nooit in errors,
 *      logs of responses — een onveilige combinatie meldt enkel de generieke
 *      tekst "Unsafe Stripe environment configuration.".
 *
 *   2. Supabase productie-guard — in élke niet-productie-omgeving mag de
 *      Supabase-URL NIET naar het productieproject wijzen
 *      (ref `ajdsiklxfmmgisdvarhv`, project t4xi-address-system). Zo kan een
 *      staging-deploy nooit stil productie muteren. Productie mét de productie-ref
 *      blijft geldig.
 *
 * SUBTILITEIT — waarom niet op NODE_ENV vertrouwen:
 *   Een staging-deploy van Next.js draait met NODE_ENV=production (build-modus).
 *   Zou de guard op NODE_ENV afgaan, dan zou staging als "productie" gelden en de
 *   guard UITSCHAKELEN — precies verkeerd. Daarom is `APP_ENV` de autoriteit;
 *   NODE_ENV is enkel de fallback voor lokaal draaien.
 *
 * BUILD-VEILIGHEID: ontbrekende/onbekende sleutels worden hier NIET afgekeurd —
 * `next build` mag niet crashen op afwezige config. De payment-laag zelf faalt
 * veilig bij ontbrekende sleutels (getStripeServer gooit, stripe-client degradeert).
 * Deze guard keurt uitsluitend AANWEZIGE, onveilige combinaties af.
 */

/** De productie-Supabase project-ref. Mag in niet-productie NOOIT de bron zijn. */
export const PRODUCTION_SUPABASE_REF = "ajdsiklxfmmgisdvarhv";

/** Generieke, lekvrije foutmelding — bevat nooit sleutelwaarden of env-namen. */
const UNSAFE_STRIPE_MESSAGE = "Unsafe Stripe environment configuration.";

export type AppEnv = "development" | "staging" | "production";
export type StripeKeyMode = "test" | "live" | "unknown";

/** Env-achtige bron. `process.env` voldoet; tests geven een deelverzameling. */
export type EnvLike = Record<string, string | undefined>;

/**
 * Bepaalt de logische app-omgeving. `APP_ENV` (of `NEXT_PUBLIC_APP_ENV`) is
 * leidend; alleen als die ontbreekt vallen we terug op NODE_ENV. Zo blijft een
 * staging-deploy (NODE_ENV=production) correct als niet-productie herkend.
 * Onbekende waarden en NODE_ENV=test gelden als 'development' (niet-productie).
 */
export function getAppEnv(env: EnvLike = process.env): AppEnv {
  // Fail-closed op Vercel: alleen de Production-deployment mag productie zijn.
  // Elke andere of onbekende Vercel-omgeving (preview, development, een typfout,
  // een toekomstige omgevingsnaam) telt als staging, ook als APP_ENV daar
  // ontbreekt of (per vergissing) op 'production' staat. Zonder deze regel valt
  // een preview zonder APP_ENV via NODE_ENV=production terug op productie.
  // Leeg = niet op Vercel (lokaal, CI): dan beslist APP_ENV zoals voorheen.
  const vercelEnv = (env.VERCEL_ENV ?? env.NEXT_PUBLIC_VERCEL_ENV ?? "").trim().toLowerCase();
  if (vercelEnv !== "" && vercelEnv !== "production") return "staging";

  const explicit = (env.APP_ENV ?? env.NEXT_PUBLIC_APP_ENV ?? "").trim().toLowerCase();
  if (explicit === "production" || explicit === "prod") return "production";
  if (explicit === "staging" || explicit === "stage") return "staging";
  if (explicit === "development" || explicit === "dev") return "development";

  // Geen (herkenbare) APP_ENV → val terug op NODE_ENV (lokaal/CI).
  const node = (env.NODE_ENV ?? "").trim().toLowerCase();
  if (node === "production") return "production";
  return "development";
}

/** True alleen voor de echte productie-omgeving. */
export function isProductionEnv(env: EnvLike = process.env): boolean {
  return getAppEnv(env) === "production";
}

/**
 * Leidt de modus (test/live) van een Stripe-sleutel af uit het prefix. Werkt voor
 * secret (sk_), restricted (rk_) én publishable (pk_) sleutels. Retourneert
 * 'unknown' voor een lege, ontbrekende of niet-herkende sleutel.
 */
export function stripeKeyMode(key: string | undefined | null): StripeKeyMode {
  const k = (key ?? "").trim();
  if (/^(sk|pk|rk)_test_/.test(k)) return "test";
  if (/^(sk|pk|rk)_live_/.test(k)) return "live";
  return "unknown";
}

/**
 * Stripe env/mode-guard (puur, testbaar, build-veilig).
 * Gooit een GENERIEKE fout bij een onveilige, AANWEZIGE combinatie:
 *   · niet-productie + een live-sleutel (secret of publishable);
 *   · productie + een test-sleutel (secret of publishable);
 *   · secret- en publishable-modus verschillen (beide bekend).
 * Onbekende/ontbrekende sleutels worden overgeslagen (geen build-crash).
 */
export function assertStripeEnvironment(
  appEnv: AppEnv,
  secretKey: string | undefined | null,
  publishableKey: string | undefined | null
): void {
  const secret = stripeKeyMode(secretKey);
  const publishable = stripeKeyMode(publishableKey);
  const prod = appEnv === "production";

  // 1. Elke bekende sleutel moet bij de omgeving passen.
  const mismatchesEnv = (mode: StripeKeyMode) =>
    mode !== "unknown" && (prod ? mode === "test" : mode === "live");
  if (mismatchesEnv(secret) || mismatchesEnv(publishable)) {
    throw new Error(UNSAFE_STRIPE_MESSAGE);
  }

  // 2. Secret en publishable mogen nooit uiteenlopen (beide bekend).
  if (secret !== "unknown" && publishable !== "unknown" && secret !== publishable) {
    throw new Error(UNSAFE_STRIPE_MESSAGE);
  }
}

/**
 * Haalt de project-ref uit een Supabase-URL (`https://<ref>.supabase.co`).
 * Retourneert null als de URL leeg of niet herkenbaar is.
 */
export function extractSupabaseRef(url: string | undefined | null): string | null {
  const u = (url ?? "").trim();
  if (!u) return null;
  const m = u.match(/^https?:\/\/([a-z0-9]+)\.supabase\.(?:co|in|net)\b/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Supabase productie-guard (puur, testbaar).
 * Gooit als een niet-productie-omgeving naar het productieproject wijst. Zo kan
 * een staging-/development-deploy nooit stilletjes productie muteren. De
 * productie-ref is niet-geheim en mag in de melding staan; er komt geen key in.
 */
export function assertSupabaseNotProductionInNonProd(
  appEnv: AppEnv,
  supabaseUrl: string | undefined | null
): void {
  if (appEnv === "production") return;
  const ref = extractSupabaseRef(supabaseUrl);
  if (ref && ref === PRODUCTION_SUPABASE_REF) {
    throw new Error(
      `[env-guard] Supabase productie-ref '${PRODUCTION_SUPABASE_REF}' geweigerd in ` +
        `omgeving '${appEnv}'. Staging/development mag NOOIT naar productie wijzen — ` +
        "zet NEXT_PUBLIC_SUPABASE_URL naar het staging-project."
    );
  }
}

/**
 * Strikte PRODUCTIE-eisen (puur, testbaar). No-op buiten productie.
 * Fail-closed: een productie-omgeving MOET expliciet en volledig kloppen, anders
 * gooit de guard. Meldingen noemen alleen de variabelenaam + classificatie —
 * NOOIT een waarde.
 *
 *   1. APP_ENV expliciet 'production' (niet enkel de NODE_ENV-fallback);
 *   2. Stripe live/live (sk_live_ + pk_live_);
 *   3. STRIPE_WEBHOOK_SECRET aanwezig met whsec_-prefix;
 *   4. NEXT_PUBLIC_SUPABASE_URL wijst naar de productie-ref.
 */
export function assertProductionRequirements(env: EnvLike = process.env): void {
  if (getAppEnv(env) !== "production") return;

  const explicit = (env.APP_ENV ?? env.NEXT_PUBLIC_APP_ENV ?? "").trim().toLowerCase();
  if (explicit !== "production" && explicit !== "prod") {
    throw new Error("[env-guard] productie vereist expliciet APP_ENV=production.");
  }
  if (stripeKeyMode(env.STRIPE_SECRET_KEY) !== "live") {
    throw new Error("[env-guard] productie vereist een live STRIPE_SECRET_KEY (sk_live_).");
  }
  if (stripeKeyMode(env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) !== "live") {
    throw new Error("[env-guard] productie vereist een live NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY (pk_live_).");
  }
  if (!(env.STRIPE_WEBHOOK_SECRET ?? "").trim().startsWith("whsec_")) {
    throw new Error("[env-guard] productie vereist STRIPE_WEBHOOK_SECRET met whsec_-prefix.");
  }
  const ref = extractSupabaseRef(env.NEXT_PUBLIC_SUPABASE_URL);
  if (ref !== PRODUCTION_SUPABASE_REF) {
    throw new Error(
      "[env-guard] productie vereist de productie-Supabase-ref in NEXT_PUBLIC_SUPABASE_URL " +
        `(classificatie: ${ref === null ? "unknown" : ref === PRODUCTION_SUPABASE_REF ? "production" : "non-production"}).`
    );
  }
}

/**
 * Is het communicatieschema (lifecycle + `communication_deliveries`) aantoonbaar
 * uitgerold?
 *
 * Zolang dit `false` is, geldt een ontbrekende RPC als het overgangsmoment: er
 * valt niets te dedupliceren wat nog niet bestaat, dus communicatie loopt door.
 * Zodra de migratie is toegepast MOET deze vlag aan: vanaf dat moment is een
 * ontbrekende RPC geen migratiemoment meer maar een schema-regressie, en die
 * hoort hard te falen in plaats van opnieuw als "migratie ontbreekt" te worden
 * gelezen.
 *
 * Bewust een expliciete deploy-vlag en geen runtime-detectie: een capability-
 * check zou tijdens een schemacache-hapering hetzelfde verkeerde antwoord geven
 * als de storing die hij moet opmerken.
 */
export function communicationSchemaReady(env: EnvLike = process.env): boolean {
  const value = (env.COMMUNICATION_SCHEMA_READY ?? "").trim().toLowerCase();
  return value === "true" || value === "1";
}

/**
 * Boot-guard: leest process.env en past alle invarianten toe. Bedoeld voor een
 * server-boot-pad (Next.js `instrumentation.ts` en de dev:staging-runner), zodat
 * een fout-geconfigureerde omgeving meteen faalt in plaats van stil naar
 * productie/live te praten. Leest geen enkele sleutel uit; geeft nooit een
 * secret terug.
 */
export function assertSafeEnvironment(env: EnvLike = process.env): void {
  const appEnv = getAppEnv(env);
  assertStripeEnvironment(appEnv, env.STRIPE_SECRET_KEY, env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  assertSupabaseNotProductionInNonProd(appEnv, env.NEXT_PUBLIC_SUPABASE_URL);
  assertProductionRequirements(env);
}
