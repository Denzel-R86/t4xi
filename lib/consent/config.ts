/**
 * Configuratie voor optionele statistiek-/marketingtrackers.
 *
 * Alle IDs zijn optioneel: zonder geldige waarde blijft de bijbehorende
 * tracker uit, wordt er geen script geladen en verschijnt de consent-banner
 * niet. Zo blijft de site "geen tracking cookies" totdat er daadwerkelijk
 * een ID is geconfigureerd — de privacyverklaring hoeft dan niet vooruit te
 * lopen op functionaliteit die nog niet bestaat.
 *
 * Validatie voorkomt dat een verkeerd ingevulde environment-waarde
 * ongefilterd in een trackerconfiguratie terechtkomt (zie Trackers.tsx).
 */

// Geëxporteerd voor de report-only CSP (lib/security/csp.ts): één bron van
// waarheid voor wat een geldig ID is. next.config.mjs (JS, geen TS-import)
// houdt een kopie; csp.test.ts borgt dat beide policies dezelfde origins geven.
export const GA_ID_PATTERN = /^G-[A-Z0-9]+$/;
export const GOOGLE_ADS_ID_PATTERN = /^AW-[0-9]+$/;
export const META_PIXEL_ID_PATTERN = /^[0-9]{10,20}$/;

/**
 * Fail-closed: op elke Vercel-build behalve Production (Preview, Development
 * of een onbekende waarde) laadt geen enkele
 * tracker, ook niet als daar per vergissing een ID staat. Zo komt testverkeer
 * nooit in de productie-properties (GA4, Google Ads, Meta). Vercel vult
 * NEXT_PUBLIC_VERCEL_ENV tijdens de build; lokaal en in CI is hij leeg.
 */
export function trackersAllowedIn(vercelEnv: string | undefined): boolean {
  const v = (vercelEnv ?? "").trim().toLowerCase();
  // Alleen Production of geen Vercel; elke andere/onbekende waarde: geen trackers.
  return v === "" || v === "production";
}
const TRACKERS_ALLOWED = trackersAllowedIn(process.env.NEXT_PUBLIC_VERCEL_ENV);

function readValidated(value: string | undefined, pattern: RegExp): string | null {
  if (!TRACKERS_ALLOWED) return null;
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return pattern.test(trimmed) ? trimmed : null;
}

export const gaMeasurementId = readValidated(
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  GA_ID_PATTERN,
);
export const googleAdsId = readValidated(
  process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,
  GOOGLE_ADS_ID_PATTERN,
);
/**
 * Conversielabel van de Google Ads-conversieactie "Betaling bevestigd"
 * (send_to = `${googleAdsId}/${label}`). Zonder geldig label of zonder Ads-ID
 * wordt er geen Ads-conversie verstuurd (fail closed).
 */
export const GOOGLE_ADS_LABEL_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
export const googleAdsPurchaseLabel = readValidated(
  process.env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL,
  GOOGLE_ADS_LABEL_PATTERN,
);
export const metaPixelId = readValidated(
  process.env.NEXT_PUBLIC_META_PIXEL_ID,
  META_PIXEL_ID_PATTERN,
);

/** Google-tag (gtag.js) draagt zowel GA4 als Google Ads-conversies. */
export const hasGoogleTag = Boolean(gaMeasurementId || googleAdsId);
export const hasStatisticsTracker = Boolean(gaMeasurementId);
export const hasMarketingTracker = Boolean(googleAdsId || metaPixelId);
export const hasOptionalTrackers = hasStatisticsTracker || hasMarketingTracker;

export type GoogleTrackerActivation = {
  initializeGA4: boolean;
  initializeGoogleAds: boolean;
  loadGoogleTag: boolean;
};

/**
 * Koppelt iedere Google-dienst strikt aan zijn eigen categorie. Een keuze voor
 * Statistieken mag Google Ads nooit laden/initialiseren en een keuze voor
 * Marketing mag GA4 nooit laden/initialiseren.
 */
export function resolveGoogleTrackerActivation(
  config: { gaMeasurementId: string | null; googleAdsId: string | null },
  consent: { statistics: boolean; marketing: boolean },
): GoogleTrackerActivation {
  const initializeGA4 = Boolean(config.gaMeasurementId && consent.statistics);
  const initializeGoogleAds = Boolean(config.googleAdsId && consent.marketing);
  return {
    initializeGA4,
    initializeGoogleAds,
    loadGoogleTag: initializeGA4 || initializeGoogleAds,
  };
}

export type ConsentCategory = "statistics" | "marketing";

/** Schema-versie van het cookie-record zelf (velden/structuur). */
export const CONSENT_SCHEMA_VERSION = 1;

/**
 * Inhoudelijke versie van de banner/het toestemmingsverzoek. Ophogen bij een
 * nieuwe leverancier, een nieuw verwerkingsdoel of een andere relevante
 * wijziging — een bestaande keuze met een oudere bannerversie wordt dan niet
 * langer als geldige toestemming behandeld en de banner verschijnt opnieuw.
 *
 * Wijzigingslog:
 *   1 — 2026-08-15: eerste versie (GA4, Google Ads, Meta Pixel als optionele
 *       categorieën statistieken/marketing).
 */
export const BANNER_VERSION = 1;

export const CONSENT_COOKIE_NAME = "t4xi_consent";
