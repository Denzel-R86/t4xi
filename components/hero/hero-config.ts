/**
 * Vaste waarden van de immersive hero (20-12-2026): raamvorm, ritme, timing.
 * Presentatie alleen; geen boekings- of prijslogica.
 */

/**
 * Raamopening in 0–100-coördinaten (zie HeroInterior). We kijken door het
 * LINKER achterraam: de C-stijl loopt links schuin af, de B-stijl staat rechts
 * rechtop, en rechtsonder hangt de hoofdsteun van de voorstoel. Rijrichting is
 * dus naar rechts; de buitenwereld schuift van rechts naar links voorbij.
 * Desktop: de borstlijn (onderkant raam) ligt op 80%.
 */
export const WINDOW_PATH = {
  desktop: "M96.6 80L96.6 16Q96.6 8 89.5 7.6L31 6.6C17 6.6 8.6 19 4.6 41L3.2 80Z",
  mobile: "M96 100L96 13Q96 4 87 4L35 4C19 4 7 20 3.5 50L3 100Z",
} as const;

/** Borstlijn (desktop, % van de hoogte): hier begint het deurpaneel. */
export const BELT_LINE_PCT = 80;

/** Ritme van de eerste paint (ms). De hero wacht nooit op animatie. */
export const HERO_MOTION = {
  logo: 300,
  sentence: 450,
  details: 350,
  cta: 350,
  ambientIn: 1200,
} as const;
