import type { AddressSuggestion } from "@/components/shared/AddressAutocomplete";

/**
 * Bestemmingsscènes van de immersive hero (20-12-2026).
 *
 * De scène volgt de BEVESTIGDE bestemming (een gekozen suggestie), nooit vrije
 * tekst, en gebruikt alleen de gestructureerde locatiegegevens die de
 * autocomplete al heeft (IATA, plaats, PDOK-label). Geen extra API-aanroep.
 * Puur presentatie: een scène heeft geen enkele invloed op prijs of route.
 *
 * Een scène zonder eigen foto (`desktopPoster: null`) toont de neutrale,
 * gerenderde nachtscène met de lichtkleur van die bestemming. Zie
 * docs/immersive-hero-3/assets.md voor de beeldspecificatie per scène.
 */
export type HeroSceneId =
  | "schiphol"
  | "amsterdam"
  | "rotterdam"
  | "utrecht"
  | "den-haag"
  | "almere"
  | "eindhoven-airport"
  | "rotterdam-airport"
  | "neutral";

export type HeroSceneConfig = {
  id: HeroSceneId;
  /** Pad onder /public, of null = gerenderde neutrale scène. */
  desktopPoster: string | null;
  mobilePoster: string | null;
  /** Intrinsieke afmetingen [breedte, hoogte] van de posters (voor next/image). */
  posterSize?: { desktop: [number, number]; mobile: [number, number] };
  /** Optionele bewegende bron (video), alleen als echte beweging nodig is. */
  animationSource?: string;
  /** Brandpunt van de foto (0–1), voor object-position per beeldverhouding. */
  focalPoint: { x: number; y: number };
  /** Scène die getoond wordt als deze niet laadt. */
  fallback: HeroSceneId;
  /** Lichtkleur van de horizon in de gerenderde scène (huisstijlpalet, geen neon). */
  glow: string;
  /** Vliegtuig in de lucht (alleen bij luchthavens). */
  airport: boolean;
};

export const HERO_SCENES: Record<HeroSceneId, HeroSceneConfig> = {
  schiphol: {
    id: "schiphol",
    desktopPoster: "/schiphol-avond.jpg",
    mobilePoster: "/hero/schiphol-blue-hour-mobile.jpg",
    posterSize: { desktop: [2000, 1334], mobile: [1000, 750] },
    focalPoint: { x: 0.59, y: 0.42 },
    fallback: "neutral",
    glow: "#E5D2AC",
    airport: true,
  },
  amsterdam: { id: "amsterdam", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#D9B98A", airport: false },
  rotterdam: { id: "rotterdam", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#C9CFD6", airport: false },
  utrecht: { id: "utrecht", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#E0C79C", airport: false },
  "den-haag": { id: "den-haag", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#CBC8C4", airport: false },
  almere: { id: "almere", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#BFC6CC", airport: false },
  "eindhoven-airport": { id: "eindhoven-airport", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#E5D2AC", airport: true },
  "rotterdam-airport": { id: "rotterdam-airport", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#E5D2AC", airport: true },
  neutral: { id: "neutral", desktopPoster: null, mobilePoster: null, focalPoint: { x: 0.5, y: 0.5 }, fallback: "neutral", glow: "#CBC8C4", airport: false },
};

export const DEFAULT_HERO_SCENE: HeroSceneId = "schiphol";

const IATA_SCENE: Record<string, HeroSceneId> = {
  AMS: "schiphol",
  EIN: "eindhoven-airport",
  RTM: "rotterdam-airport",
};

/** Plaatsnaam (genormaliseerd) → scène. Alleen exacte plaatsnamen. */
const CITY_SCENE: Record<string, HeroSceneId> = {
  amsterdam: "amsterdam",
  rotterdam: "rotterdam",
  utrecht: "utrecht",
  "den haag": "den-haag",
  "s-gravenhage": "den-haag",
  "'s-gravenhage": "den-haag",
  "the hague": "den-haag",
  almere: "almere",
  schiphol: "schiphol",
};

function norm(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/** Plaatsnaam uit een PDOK/Google-label: "Straat 1, 1234 AB Plaats" of "Straat 1, Plaats, NL". */
export function cityFromLabel(label: string): string | null {
  const parts = label.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const tail = parts[1].replace(/^\d{4}\s?[a-z]{2}\s+/i, "");
  return tail || null;
}

/** Korte namen voor luchthavens in de grote hero-zin (de volledige naam blijft de waarde). */
const IATA_SHORT: Record<string, string> = {
  AMS: "Schiphol",
  RTM: "Rotterdam Airport",
  EIN: "Eindhoven Airport",
  GRQ: "Groningen Airport",
  MST: "Maastricht Airport",
};

/**
 * Compacte, duidelijke naam voor de hero: luchthavens zonder "(IATA)" en met een
 * korte naam waar die bestaat; adressen = straat + huisnummer (eerste deel).
 * Alleen weergave — de quote en de handoff gebruiken altijd `label`.
 */
export function heroDisplayLabel(s: AddressSuggestion, fallback: (s: AddressSuggestion) => string): string {
  const loc = s.location;
  if (s.source === "local" && loc?.type === "airport") {
    return (loc.iata && IATA_SHORT[loc.iata]) || loc.name.replace(/\s*\([A-Z]{3}\)\s*$/, "");
  }
  return fallback(s);
}

/** Scène voor een bevestigde suggestie; onbekend of vrije tekst → null (huidige scène blijft). */
export function sceneForSuggestion(s: AddressSuggestion | null): HeroSceneId | null {
  if (!s || s.source === "free") return null;
  const loc = s.location;
  if (loc?.iata && IATA_SCENE[loc.iata]) return IATA_SCENE[loc.iata];
  if (loc?.type === "airport") return "neutral";
  const city = loc?.city ?? cityFromLabel(s.label);
  if (!city) return "neutral";
  return CITY_SCENE[norm(city)] ?? "neutral";
}
