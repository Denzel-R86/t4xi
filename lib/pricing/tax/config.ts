// ─────────────────────────────────────────────────────────────────────────────
// Fiscale configuratie voor de prijsengine. Versieerbaar, met geldigheids-
// periodes en een verificatie- en vrijgavestatus per land en uitvoeringsvorm.
//
// Kernregel (besluit eigenaar 04-12-2026): GEEN automatische terugval naar
// Nederlandse btw. Ontbreekt een land, een geldig tarief, een geverifieerde
// regel of een vrijgave, dan geeft de module geen prijs (offerte).
//
// Tarieven zijn publieke wetgeving en staan daarom in code, met bron. Een
// nieuwe of gewijzigde regel = nieuwe CONFIG_VERSION, zodat iedere prijs en
// factuur reproduceerbaar blijft (de versie gaat mee in de snapshot).
// ─────────────────────────────────────────────────────────────────────────────

export type CountryCode = "NL" | "BE" | "DE" | "FR" | "LU";
export type Execution = "own" | "partner";
export type CustomerKind = "b2c" | "b2b";
export type Regime = "domestic" | "oss" | "local_registration" | "reverse_charge";

/** Hoe het tarief voor het traject in een land wordt bepaald. */
export type RateRule =
  | { kind: "flat"; ratePct: number }
  /**
   * Duitsland, § 12 Abs. 2 Nr. 10 UStG: taxivervoer binnen één gemeente of met
   * een vervoersafstand van ten hoogste 50 km → verlaagd tarief, anders standaard.
   * Open punt: of heen- en terugrit samen tellen (BFH V R 18/05).
   */
  | { kind: "de_taxi_distance"; reducedPct: number; standardPct: number; thresholdKm: number };

export type Verification = "verified" | "unverified";

export type CountryTaxRule = {
  country: CountryCode;
  validFrom: string; // YYYY-MM-DD, inclusief
  validTo: string | null; // YYYY-MM-DD, inclusief; null = open
  rate: RateRule;
  rateStatus: Verification;
  /** Regime per klantsoort voor een in NL gevestigde vervoerder. */
  regime: Record<CustomerKind, { regime: Regime; status: Verification } | null>;
  sources: string[];
};

/**
 * Vrijgave per land × uitvoering × klantsoort. Alleen een expliciete `true`
 * laat een prijs toe; de status van tarief en regime moet daarnaast
 * "verified" zijn. Vrijgave is een besluit van de eigenaar, niet van de code.
 */
export type ReleaseMatrix = Partial<Record<CountryCode, Partial<Record<Execution, Partial<Record<CustomerKind, boolean>>>>>>;

export type TaxConfig = {
  version: string;
  rules: CountryTaxRule[];
  release: ReleaseMatrix;
  /**
   * EU-KOR (kleineondernemersregeling in andere lidstaten, art. 284 btw-
   * richtlijn). Voorzien, niet geïmplementeerd: de module weigert een
   * configuratie waarin dit aan staat.
   */
  euSmallBusinessScheme: false;
};

export const TAX_CONFIG: TaxConfig = {
  version: "2026-12-04.1",
  euSmallBusinessScheme: false,
  rules: [
    {
      country: "NL",
      validFrom: "2019-01-01",
      validTo: null,
      rate: { kind: "flat", ratePct: 9 },
      rateStatus: "verified",
      regime: {
        b2c: { regime: "domestic", status: "verified" },
        b2b: { regime: "domestic", status: "verified" },
      },
      sources: ["Wet OB 1968, tabel I (personenvervoer verlaagd tarief, 9% sinds 2019)"],
    },
    {
      country: "DE",
      validFrom: "2021-07-01",
      validTo: null,
      rate: { kind: "de_taxi_distance", reducedPct: 7, standardPct: 19, thresholdKm: 50 },
      // 7%/19% en de 50 km-grens zijn bevestigd; de toepassing op een
      // grensoverschrijdende rit (welke afstand telt) nog niet.
      rateStatus: "unverified",
      regime: {
        // B2C: Union-OSS sinds JStG 2020 (1-7-2021) mogelijk zonder registratie in DE.
        b2c: { regime: "oss", status: "unverified" },
        // B2B: geen verlegging voor taxivervoer door buitenlandse ondernemers
        // (§ 13b Abs. 6 Nr. 2 UStG) → registratie in DE.
        b2b: { regime: "local_registration", status: "verified" },
      },
      sources: [
        "§ 12 Abs. 2 Nr. 10 UStG; Finanzamt-informatie taxi 7% ≤ 50 km",
        "§ 13b Abs. 6 Nr. 2 UStG",
        "https://www.finanzamt.sachsen.de/personenbefoerderung-6398.html",
        "https://www.kmlz.de/de/Umsatzsteuer/Newsletter_39_2020",
      ],
    },
    {
      country: "BE",
      validFrom: "2021-07-01",
      validTo: null,
      // Waarschijnlijk 6% (KB nr. 20, tabel A); niet uit een officiële bron bevestigd.
      rate: { kind: "flat", ratePct: 6 },
      rateStatus: "unverified",
      regime: {
        b2c: { regime: "oss", status: "unverified" },
        b2b: null, // verleggingsregel voor personenvervoer onbekend
      },
      sources: ["KB nr. 20 (6%, tabel A) — rubriek personenvervoer te bevestigen bij FOD Financiën"],
    },
  ],
  // Eerste vrijgave: uitsluitend Nederlands eigen personenvervoer.
  release: {
    NL: { own: { b2c: true, b2b: true } },
  },
};
