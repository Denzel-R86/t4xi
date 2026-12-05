/**
 * Nonce-CSP in REPORT-ONLY (Experience 2.0 · S1, masterplan §9).
 *
 * Twee CSP-headers leven naast elkaar:
 *   · `Content-Security-Policy` (next.config.mjs) — ONGEWIJZIGD en afgedwongen,
 *     met `'unsafe-inline'`. Die bepaalt wat de browser werkelijk blokkeert.
 *   · `Content-Security-Policy-Report-Only` (proxy.ts, deze module) — per request
 *     een nonce + `'strict-dynamic'`. De browser blokkeert hiermee NIETS; hij meldt
 *     alleen wat onder deze policy geblokkeerd zou zijn (console + report-uri).
 * Een browser evalueert elke policy apart: een resource moet door alle
 * afgedwongen policies heen; report-only policies rapporteren alleen. Een nonce
 * op een script schaadt de afgedwongen policy niet (`'unsafe-inline'` staat
 * daar nonce-loze én genoncede inline scripts toe, zolang die policy zelf GEEN
 * nonce bevat — voeg er dus nooit een nonce aan toe zolang `'unsafe-inline'`
 * nog nodig is: een nonce zet `'unsafe-inline'` in die policy uit).
 *
 * Next.js 16 leest de nonce uit de REQUEST-header `content-security-policy`
 * of — als die ontbreekt — `content-security-policy-report-only`
 * (next/dist/server/app-render/app-render.js) en zet hem op zijn eigen
 * framework-/chunk-/inline-scripts. Dat werkt alleen op DYNAMISCH gerenderde
 * pagina's; statisch voorgerenderde HTML heeft geen nonce (zie F-47).
 *
 * Tracker-origins (GA4/Google Ads/Meta Pixel) volgen exact de afgedwongen
 * policy: alleen bij een geldig ID, met dezelfde origins. Anders meldt
 * report-only elke toegestane trackerhit als overtreding en vervuilt dat de
 * S1-observatie die het enforce-besluit moet dragen.
 *
 * Pure functies, geen I/O: getest in csp.test.ts.
 */

import { GA_ID_PATTERN, GOOGLE_ADS_ID_PATTERN, META_PIXEL_ID_PATTERN } from "@/lib/consent/config";

export const CSP_REPORT_PATH = "/api/csp-report";

export type CspSources = {
  sanityProjectId: string;
  sanityDataset: string;
  /** Exacte https-origin van het Supabase-project, of null. */
  supabaseOrigin: string | null;
  /** Google-tag (GA4 of Ads), Google Ads en Meta Pixel: elk met een geldig ID. */
  trackers: { google: boolean; ads: boolean; meta: boolean };
};

/** Gelijk aan next.config.mjs (trackerScriptSrc/trackerConnectSrc/trackerImgSrc). */
const GOOGLE_SCRIPT_ORIGIN = "https://www.googletagmanager.com";
const GOOGLE_CONNECT_ORIGINS = "https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com";
/** Google Ads: gelijk aan googleAds*Src in next.config.mjs. */
const ADS_SCRIPT_ORIGINS = "https://www.googleadservices.com https://www.google.com";
const ADS_IMG_ORIGINS =
  "https://www.googletagmanager.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://pagead2.googlesyndication.com https://www.google.com https://www.google.nl https://www.google.be";
const ADS_CONNECT_ORIGINS =
  "https://www.googleadservices.com https://googleads.g.doubleclick.net https://pagead2.googlesyndication.com https://www.google.com https://www.google.nl https://www.google.be https://ad.doubleclick.net";
const ADS_FRAME_ORIGIN = "https://www.googletagmanager.com";
const META_SCRIPT_ORIGIN = "https://connect.facebook.net";
const META_ENDPOINT_ORIGIN = "https://www.facebook.com";

function isValidId(value: string | undefined, pattern: RegExp): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && pattern.test(trimmed));
}

const SANITY_PROJECT_RE = /^[a-z0-9]+$/;
const SANITY_DATASET_RE = /^[a-z0-9_-]+$/;
/** base64/base64url, 16–64 tekens: dezelfde tekenset die Next accepteert. */
const NONCE_RE = /^[A-Za-z0-9+/_-]{16,64}={0,2}$/;

/**
 * Leest de publieke bronnen met dezelfde strikte validatie als next.config.mjs:
 * een environment-waarde mag nooit een extra origin of directive injecteren.
 * Ongeldig → null (de proxy laat de report-only header dan weg; de afgedwongen
 * CSP en de build-guard in next.config.mjs blijven de autoriteit).
 */
export function cspSourcesFromEnv(env: Record<string, string | undefined>): CspSources | null {
  const sanityProjectId = env.NEXT_PUBLIC_SANITY_PROJECT_ID?.trim() || "95pzjxjq";
  const sanityDataset = env.NEXT_PUBLIC_SANITY_DATASET?.trim() || "production";
  if (!SANITY_PROJECT_RE.test(sanityProjectId) || !SANITY_DATASET_RE.test(sanityDataset)) return null;
  let supabaseOrigin: string | null = null;
  try {
    const raw = env.NEXT_PUBLIC_SUPABASE_URL;
    if (raw) {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:") supabaseOrigin = parsed.origin;
    }
  } catch {
    supabaseOrigin = null;
  }
  const ads = isValidId(env.NEXT_PUBLIC_GOOGLE_ADS_ID, GOOGLE_ADS_ID_PATTERN);
  const trackers = {
    google: isValidId(env.NEXT_PUBLIC_GA_MEASUREMENT_ID, GA_ID_PATTERN) || ads,
    ads,
    meta: isValidId(env.NEXT_PUBLIC_META_PIXEL_ID, META_PIXEL_ID_PATTERN),
  };
  return { sanityProjectId, sanityDataset, supabaseOrigin, trackers };
}

/** 128 bit uit de CSPRNG, base64. Uniek per request. */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** De report-only policy. Deterministisch op de nonce na. */
export function buildReportOnlyCsp(nonce: string, sources: CspSources, opts: { isDev: boolean }): string {
  if (!NONCE_RE.test(nonce)) throw new Error("Ongeldige CSP-nonce.");
  const { sanityProjectId, sanityDataset, supabaseOrigin, trackers } = sources;
  // Onder 'strict-dynamic' negeert CSP3 host-bronnen in script-src (trackers
  // laden via genoncede Next-scripts); ze staan er als CSP2-fallback, net als
  // js.stripe.com. connect-src en img-src zijn wél bepalend.
  const trackerScript = [
    trackers.google ? GOOGLE_SCRIPT_ORIGIN : "",
    trackers.ads ? ADS_SCRIPT_ORIGINS : "",
    trackers.meta ? META_SCRIPT_ORIGIN : "",
  ];
  const trackerConnect = [
    trackers.google ? GOOGLE_CONNECT_ORIGINS : "",
    trackers.ads ? ADS_CONNECT_ORIGINS : "",
    trackers.meta ? META_ENDPOINT_ORIGIN : "",
  ];
  const trackerImg = [trackers.ads ? ADS_IMG_ORIGINS : "", trackers.meta ? META_ENDPOINT_ORIGIN : ""];
  const trackerFrame = trackers.ads ? ADS_FRAME_ORIGIN : "";
  // Stripe: exact de bronnen van de afgedwongen CSP. Stripe documenteert daarnaast
  // `*.js.stripe.com` (optioneel, performance), `link.com` (alleen met Link) en
  // `maps.googleapis.com` (alleen Address Element met eigen Maps-key). Niet
  // aangetoond nodig voor onze Payment Element-integratie, dus bewust NIET hier:
  // gebruikt Stripe ze toch, dan levert report-only precies dat bewijs (zie
  // masterplan §9 S1, Stripe-analyse).
  return [
    "default-src 'self'",
    // Nonce + strict-dynamic: alleen scripts met de nonce, plus wat díé scripts
    // laden (Next-chunks, Stripe.js via loadStripe). 'self' en js.stripe.com zijn
    // alleen fallback voor CSP2-browsers; CSP3 negeert ze naast strict-dynamic.
    // Dev: React/Next gebruiken eval voor foutstacks.
    [
      `script-src 'nonce-${nonce}' 'strict-dynamic' 'self' https://js.stripe.com`,
      ...trackerScript,
      opts.isDev ? "'unsafe-eval'" : "",
    ].filter(Boolean).join(" "),
    // Stijlen blijven zoals afgedwongen: React style-attributen en Stripe/next-font
    // inline-stijlen. Een nonce hier zou 'unsafe-inline' uitschakelen. Buiten S1.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    [`img-src 'self' data: blob: https://cdn.sanity.io/images/${sanityProjectId}/${sanityDataset}/`, ...trackerImg]
      .filter(Boolean).join(" "),
    "worker-src 'self' blob:",
    [
      "connect-src 'self'",
      supabaseOrigin ?? "",
      "https://api.pdok.nl https://places.googleapis.com https://api.stripe.com",
      `https://${sanityProjectId}.api.sanity.io https://${sanityProjectId}.apicdn.sanity.io wss://${sanityProjectId}.api.sanity.io`,
      ...trackerConnect,
    ].filter(Boolean).join(" "),
    // Payment Element + 3D Secure (hooks) draaien in Stripe-iframes.
    ["frame-src 'self' https://js.stripe.com https://hooks.stripe.com", trackerFrame].filter(Boolean).join(" "),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Gelijk aan de afgedwongen header + X-Frame-Options SAMEORIGIN (Presentation).
    "frame-ancestors 'self'",
    `report-uri ${CSP_REPORT_PATH}`,
  ].join("; ");
}
