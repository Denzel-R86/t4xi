// SERVER-ONLY module: gebruikt de service-role client en mag nooit in een
// client component worden geïmporteerd. (Idiomatische guard `import "server-only"`
// kan later worden toegevoegd zodra het pakket als dependency wordt opgenomen.)
import { qualifyStationInput } from "./ns-stations";
import {
  quoteDurationProduct,
  readDurationRates,
  type DayTripMode,
  type DurationProductType,
} from "./duration-product";
import { marginShadowForLog } from "./margin-shadow";
import {
  createPricingReadClient,
  createPricingLogClient,
  type PricingSupabaseClient,
} from "@/lib/supabase/server";
import type { Json, Tables, TablesInsert } from "@/lib/types/database";
import { resolveLocationSlug, resolvePriorityLocationSlug } from "@/lib/pricing/location-aliases";
import { getDrivingRoute, type DrivingRoute } from "@/lib/pricing/routing";
import {
  infraFailureFor,
  noteInfraFailure,
  type InfraFailureCategory,
  type InfraFailureLogEntry,
  type InfraFailureStage,
} from "@/lib/pricing/infra-failure";
import { priceFromDistance, DEFAULT_DISTANCE_TARIFF } from "@/lib/pricing/distance-tariff";
import {
  classifyDestination,
  computeShadowDeadhead,
  type DeadheadConfig,
  type ShadowDeadheadResult,
} from "@/lib/pricing/deadhead-shadow";
import {
  normalizeOfficialWoonplaats,
  resolveZoneCityIdFromWoonplaats,
  resolveZoneCityIdFromPostcode4Fallback,
  couldPlausiblyBeInZone,
  PLAUSIBLE_ZONE_MIN_DISTANCE_KM_FLOOR,
} from "@/lib/pricing/deadhead-zone";
import {
  lookupOfficialWoonplaats as pdokLookupOfficialWoonplaats,
  PdokLookupError,
  PDOK_ZONE_LOOKUP_TIMEOUT_MS,
} from "@/lib/pricing/pdok-woonplaats";
import { resolveBaseIdForGemeente, normalizeGemeenteNaam } from "@/lib/pricing/service-area";
import {
  computeApproachFee,
  computeApproachNightPremiumCents,
  type ApproachFeeConfig,
  type ApproachFeeResult,
} from "@/lib/pricing/approach-fee";
import { isNightTariff } from "@/lib/pricing/departure-time";
import {
  isServiceFailure,
  toLogEntry,
  type RoutingFailure,
  type RoutingFailureLogEntry,
} from "@/lib/pricing/routing-failure";
import {
  buildFallbackLevels,
  isFallbackEligible,
  resolveLevel,
} from "@/lib/pricing/route-fallback";
import {
  resolveArrivalSurcharge,
  applyArrivalSurcharge,
  type AirportArrivalSurcharge,
  type AirportArrivalSurchargeConfig,
} from "@/lib/pricing/airport-arrival-surcharge";
import {
  lookupOfficialGemeente as pdokLookupOfficialGemeente,
  PdokGemeenteLookupError,
  PDOK_GEMEENTE_LOOKUP_TIMEOUT_MS,
} from "@/lib/pricing/pdok-gemeente";
import { eurosToCents } from "@/lib/payments/create-intent";

/**
 * T4XI Pricing Service — v1 (App Router, server-side).
 *
 * Bron van waarheid: `fixed_route_prices` (price = enkel, return_price = retour).
 * Voor vaste routes wordt de retourprijs RECHTSTREEKS uit `return_price` gelezen;
 * er wordt GEEN kortingsmodel toegepast.
 *
 * Fallback (afstand-tarief): bestaat er geen vaste route, dan wordt — mits een
 * routing-API een echte rij-afstand + rijtijd levert — een BINDENDE prijs berekend
 * met het door de eigenaar goedgekeurde cost-plus-tarief (zie distance-tariff.ts).
 * Levert de routing niets op (geen key/fout/onbekend), dan blijft het "offerte op
 * aanvraag". De afstandsbron is Google Directions (zie routing.ts).
 */

/** Enige centrale standaard voor callers die geen interne klasse selecteren. */
export const DEFAULT_VEHICLE_CLASS = "executive-ev";
const QUOTE_ON_REQUEST_MESSAGE = "Offerte op aanvraag";

// ── Types ───────────────────────────────────────────────────────────────────

export type PricingQuoteInput = {
  /** slug, locatienaam of vrije tekst voor het ophaalpunt */
  pickup: string;
  /** slug, locatienaam of vrije tekst voor de bestemming */
  dropoff: string;
  /** voertuigklasse-code; standaard 'executive-ev' */
  vehicleClass?: string;
  passengers?: number;
  luggage?: number;
  /** retourrit gevraagd? */
  returnTrip?: boolean;
  /**
   * Gepland vertrektijdstip als UTC ISO-8601-instant (zie
   * lib/pricing/departure-time.ts). Uitsluitend gebruikt voor traffic-aware
   * routing bij het afstand-tarief. Ontbreekt/verleden → noodwaarde nu + 1 min.
   */
  departureAt?: string;
  /**
   * Gepland vertrek van de RETOURrit als UTC ISO-8601-instant. Alleen relevant bij
   * returnTrip; gebruikt om per ritdeel te bepalen of het nachttarief geldt.
   */
  returnDepartureAt?: string;
  /**
   * INTERN. Standaard true. Op `false` slaat de service het afstand-tarief
   * (Google-routing) over en levert alleen een vaste route óf "offerte op
   * aanvraag". Gebruikt door de booking-tak ZONDER geldige prijs-snapshot: een
   * dynamische prijs mag daar nooit bindend worden en Google mag niet opnieuw
   * worden aangeroepen. De publieke quote-API zet dit nooit.
   */
  allowDistanceTariff?: boolean;
  /**
   * Duurproduct (dagtocht, chauffeur per uur, bruiloft, event). Aanwezig →
   * de prijs komt uit de duurprijsregel in lib/pricing/duration-product.ts,
   * met dezelfde aanrijbasis en routing als het afstand-tarief. Afwezig →
   * ongewijzigd gedrag (vaste route of afstand-tarief).
   */
  product?: DurationProductRequest;
};

/** Door de klant gekozen duurproduct. */
export type DurationProductRequest = {
  type: DurationProductType;
  /** Brengen en ophalen, of chauffeur blijft (verplicht bij een dagtocht). */
  mode?: DayTripMode;
  /** Dagtocht: verblijfsduur; uurproducten: dienstduur. Hele of halve uren. */
  hours: number;
  /**
   * Dagtocht met tweede bestemming (05-12-2026, bijv. Delft → Den Haag): de rit
   * ernaartoe tijdens het verblijf en de terugrit vanaf daar tellen volledig mee.
   */
  via?: string;
};

/** Publieke samenvatting van een geprijsd duurproduct (geen kostenparameters). */
export type DurationProductSummary = {
  type: DurationProductType;
  mode: DayTripMode | null;
  hours: number;
  stayHours: number;
  customerServiceHours: number;
  minimumHours: number;
  extraHourPriceCents: number;
  /** Dagtocht met brengen/ophalen: chauffeur rijdt tussendoor terug of wacht. */
  betweenLegs: "reposition" | "wait" | null;
  /** Tweede bestemming van een dagtocht, zoals de klant hem opgaf; anders null. */
  via: string | null;
};

export type UnavailableReason =
  | "invalid_input"
  | "unknown_location"
  | "route_not_fixed"
  | "capacity_exceeded"
  | "data_unavailable"
  /**
   * Luchthaven-pickup zonder actieve toeslagconfiguratie (2026-10-10). De
   * gespiegelde basisprijs is BEWUST niet de terugvaloptie: die zou de rit te
   * goedkoop bindend maken. INTERNE reden — de publieke response toont
   * uitsluitend "Offerte op aanvraag".
   */
  | "airport_arrival_surcharge_missing"
  /**
   * Luchthaven-pickup waarbij de toeslagconfiguratie niet gelezen KON worden:
   * queryfout, timeout, of een ontbrekende service-role-client. Zelfde
   * fail-closed gedrag, andere oorzaak — onderscheiden zodat een storing in de
   * logs niet op een ontbrekende configuratie lijkt.
   */
  | "airport_arrival_surcharge_unavailable"
  /**
   * Diagnostiek (2026-11-19): de pickup ligt bevestigd buiten elk servicegebied
   * (PDOK-gemeente niet toegewezen). Vóór deze reden verscheen dit als
   * `unknown_location`, wat op een herkenningsfout leek. INTERNE reden — de
   * publieke response toont uitsluitend "Offerte op aanvraag".
   */
  | "outside_service_area"
  /**
   * Diagnostiek (2026-11-19): de pickup ligt in een servicegebied, maar verder
   * dan de maximale aanrijafstand. INTERNE reden, zelfde publieke tekst.
   */
  | "beyond_max_approach"
  /**
   * Wijk → stad-terugval (2026-10-15) leverde op hetzelfde specificiteitsniveau
   * MEERDERE routes met verschillende prijzen op. Er is dan geen objectieve
   * keuze, dus valt de offerte fail-closed terug op "Offerte op aanvraag" in
   * plaats van willekeurig een prijs te kiezen. INTERNE reden; de publieke
   * response toont uitsluitend de gewone tekst.
   */
  | "route_fallback_ambiguous"
  /**
   * Geen vaste route EN de routingdienst was onbereikbaar (2026-10-16). Tot nu
   * toe viel dit samen met `route_not_fixed`, waardoor het wegvallen van het
   * afstand-tarief op 2026-09-08 vijf weken onzichtbaar bleef. De categorie
   * staat achter het koppelteken, bijv. "routing_unavailable:service_disabled".
   * INTERNE reden; publiek blijft het "Offerte op aanvraag".
   */
  | `routing_unavailable:${string}`
  /** Duurproduct: tarieven niet (geldig) geconfigureerd. INTERN. */
  | "duration_not_configured"
  /**
   * Duurproduct met een bestemming buiten Nederland. Bewust GEEN terugval op
   * Nederlandse btw: internationale ritten wachten op de fiscale module.
   */
  | "duration_outside_nl"
  /** Duurproduct langer dan één werkdag: meerdaags of partneropdracht. */
  | "duration_too_long";

/** Richting van de vlucht bij een luchthavenrit. */
export type FlightDirection = "arrival" | "departure";

/**
 * Luchthavencontext van een rit — DE ENIGE plek waar richting wordt bepaald.
 *
 * De quote-API, het boekingsformulier en de booking-route lezen allemaal dit
 * object. Geen van drieën leidt zelf iets af uit slugs of adresteksten; dan
 * ontstaan er drie definities die stilzwijgend uit elkaar lopen.
 *
 * Afgeleid van `locations.location_type`, niet van de slug — een naamconventie
 * is geen contract.
 */
export type AirportContext = {
  pickupIsAirport: boolean;
  dropoffIsAirport: boolean;
  /** Ophalen ván een luchthaven: aankomende vlucht, wachttijd vanaf de landing. */
  isAirportPickup: boolean;
  /** Brengen náár een luchthaven: vertrekkende vlucht. */
  isAirportDropoff: boolean;
  /** Eén van beide zijden is een luchthaven → vluchtnummer verplicht. */
  isAirportTransfer: boolean;
  /**
   * arrival wint van departure wanneer beide zijden een luchthaven zijn: bij een
   * transfer tussen luchthavens is de ophaling het operationeel bepalende deel,
   * want daar staat de chauffeur te wachten.
   */
  flightDirection: FlightDirection | null;
};

/** Geen luchthaven aan beide zijden — ook gebruikt als de locaties onbekend zijn. */
export const NO_AIRPORT: AirportContext = {
  pickupIsAirport: false,
  dropoffIsAirport: false,
  isAirportPickup: false,
  isAirportDropoff: false,
  isAirportTransfer: false,
  flightDirection: null,
};

/** Bepaalt de luchthavencontext uit twee (mogelijk onbekende) locaties. */
export function airportContext(
  pickup: { location_type: string | null } | null,
  dropoff: { location_type: string | null } | null
): AirportContext {
  const pickupIsAirport = pickup?.location_type === "airport";
  const dropoffIsAirport = dropoff?.location_type === "airport";
  return {
    pickupIsAirport,
    dropoffIsAirport,
    isAirportPickup: pickupIsAirport,
    isAirportDropoff: dropoffIsAirport,
    isAirportTransfer: pickupIsAirport || dropoffIsAirport,
    flightDirection: pickupIsAirport ? "arrival" : dropoffIsAirport ? "departure" : null,
  };
}

/**
 * Interne (NOOIT publiek te lekken) doorsnede van de pickup-aanrijcomponent
 * die daadwerkelijk in `price`/`singlePrice`/`returnPrice` is verwerkt
 * (2026-08-18). `null` = geen aanrijcomponent van toepassing — vaste route,
 * of een dynamische rit waarvan de pickup binnen de vrije afstand valt (dan
 * is de component €0, maar nog steeds "toegepast": zie `customerComponentCents`).
 *
 * Bewust GEEN `driverPayout`/`chauffeurCost`/`settlement`-veldnamen:
 * `t4xiAbsorbedReferenceCents` is een boekhoudkundige referentie, geen
 * technisch afgedwongen chauffeursuitbetaling (die bestaat vandaag niet —
 * zie het auditrapport van 2026-08-18).
 */
export type PickupApproachBreakdown = {
  baseId: string;
  baseSlug: string;
  serviceAreaGemeente: string;
  distanceKm: number;
  durationMin: number;
  referenceCents: number;
  exemptionFactor: number;
  customerSharePct: number;
  customerComponentBeforeCapCents: number;
  /** Dag-gecapte klantcomponent (max 2500ct) — ONGEWIJZIGD door de nachtpremie hieronder. */
  customerComponentCents: number;
  capped: boolean;
  t4xiAbsorbedReferenceCents: number;
  /**
   * Nachtpremie (2026-08-19, commercieel akkoord — optie B): `true` als de
   * OORSPRONKELIJKE pickup-tijd (input.departureAt — nooit een retourtijd)
   * binnen het bestaande nachtvenster van PR #19 valt (isNightTariff).
   * Bepaalt of `approachNightPremiumCents` hieronder > 0 is. Bij een retour
   * blijft dit gebaseerd op UITSLUITEND de heenreis-pickup — nooit de
   * retourtijd, en nooit tweemaal toegepast.
   */
  isNightPickup: boolean;
  /**
   * Eenmalige 15%-nachtpremie op `customerComponentCents` (0 overdag).
   * Zelfde tarief/afrondingsregel als PR #19's bestaande nachttoeslag (zie
   * computeApproachNightPremiumCents in approach-fee.ts) — geen tweede
   * definitie van "nacht" of van de toeslagformule.
   */
  approachNightPremiumCents: number;
  /**
   * customerComponentCents + approachNightPremiumCents — puur informatief
   * (logging/rapportage). Maximaal 2500 + round(2500×0.15) = 2875ct (€28,75).
   */
  totalPickupContributionCents: number;
};

/**
 * SHADOW-ONLY, INTERN logregel voor het pickup-aanrijmodel (2026-08-18) —
 * uitsluitend voor `pricing_quote_logs.price_breakdown`, nooit publiek. Bewust
 * GEEN `driverPayout`/`chauffeurCost`/`settlement`-veldnamen: dit is een
 * rekenkundige referentie, geen technisch afgedwongen chauffeursuitbetaling
 * (die bestaat vandaag niet in dit systeem — zie het auditrapport van
 * 2026-08-18). Bevat NOOIT PII of secrets — uitsluitend ids/gemeentenaam/
 * afstand/tijd/bedragen.
 */
export type PickupApproachLogEntry =
  | (PickupApproachBreakdown & { outcome: "applied"; finalPriceCents: number })
  | { outcome: "offer_on_request"; reason: "beyond_max_approach_km" | "unassigned_service_area" | "config_or_routing_unavailable" };

/**
 * Economische prijsbodem (2026-08-19, hotfix) — INTERN, NOOIT publiek te
 * lekken. Voorkomt dat een dynamische aanrijrit (basis + aanrijcomponent)
 * ooit goedkoper uitkomt dan dezelfde bestemming vanuit een vergelijkbare,
 * bestaande vaste route vanaf de standplaats zelf. `referencePriceCents` komt
 * UITSLUITEND uit de bestaande `fixed_route_prices`-catalogus (nooit een
 * hardcoded bedrag) — opgezocht via de locatie waarnaar de standplaats-
 * postcode zelf resolveert. `null` op het quote-resultaat = geen vergelijkbare
 * vaste route gevonden (of niet van toepassing) → de bestaande dynamische
 * formule blijft ongewijzigd gelden.
 */
export type PickupApproachEconomicFloor = {
  /** Slug van de locatie waarnaar de standplaats-postcode zelf resolveert (bv. "almere-poort"). */
  referenceLocationSlug: string;
  /** Vaste prijs van referenceLocationSlug → dezelfde bestemming/voertuigklasse, in cent. */
  referencePriceCents: number;
  /** X (enkele-reisprijs vóór aanrijcomponent, evt. deadhead-aangepast) vóór de bodem, in cent. */
  originalRidePriceCents: number;
  /** max(originalRidePriceCents, referencePriceCents) — de uiteindelijk gebruikte X, in cent. */
  flooredRidePriceCents: number;
  /** true als de referentieprijs daadwerkelijk hoger was dan de oorspronkelijke berekening. */
  floorApplied: boolean;
};

export type PricingQuoteResult =
  | {
      available: true;
      source: "fixed_route_prices" | "distance_tariff" | "duration_product";
      /** Alleen bij een duurproduct: publieke samenvatting. */
      durationProduct?: DurationProductSummary;
      /** toegepaste prijs (retour indien gevraagd én beschikbaar, anders enkel) — HELE euro's, uitsluitend presentatie. */
      price: number;
      singlePrice: number;
      returnPrice: number | null;
      returnApplied: boolean;
      /**
       * Centnauwkeurige, DEFINITIEVE bedragen (2026-08-18) — de bron van
       * waarheid voor snapshot/boeking/retry. `price`/`singlePrice`/
       * `returnPrice` hierboven zijn uitsluitend een afgeronde presentatie
       * van dezelfde waarde; er vindt nergens stroomafwaarts een aparte
       * euro→cent-herberekening plaats.
       */
      priceCents: number;
      singlePriceCents: number;
      returnPriceCents: number | null;
      /**
       * Enkele-reisprijs van UITSLUITEND de passagiersrit (evt. deadhead-
       * aangepast), in cent — EXCLUSIEF de pickup-aanrijcomponent (2026-08-19,
       * optie B). Voor een vaste route gelijk aan `singlePriceCents`
       * (`pickupApproach` is dan altijd `null`). snapshot.ts gebruikt dit —
       * niet `singlePriceCents` — om PR #19's bestaande nachttoeslag
       * UITSLUITEND over de passagiersrit te berekenen; de aanrijcomponent
       * krijgt zijn eigen, eenmalige nachtpremie via
       * `pickupApproach.approachNightPremiumCents`. Zo wordt de component
       * nooit ongemerkt nogmaals (of dubbel bij een retour) met het
       * nachttarief vermenigvuldigd.
       */
      rideOnlySinglePriceCents: number;
      currency: "EUR";
      vatRate: number;
      distanceKm: number;
      estimatedDurationMin: number;
      vehicleClass: string;
      route: { pickupSlug: string; dropoffSlug: string; label: string | null };
      /** @deprecated gebruik `airport.isAirportTransfer` — blijft voor bestaande callers. */
      isAirportTransfer: boolean;
      airport: AirportContext;
      dataSource: "supabase" | "routing";
      /**
       * Manipulatie-bestendige vingerafdruk van de prijsbepalende invoer
       * (pickup/dropoff/klasse/retour). Wordt in de snapshot opgeslagen en bij het
       * bevestigen van de boeking opnieuw berekend en vergeleken. Zie quoteFingerprint.
       */
      fingerprint: string;
      /** INTERN — zie PickupApproachBreakdown. Nooit in de publieke API-response opnemen. */
      pickupApproach: PickupApproachBreakdown | null;
      /** INTERN — zie PickupApproachEconomicFloor. Nooit in de publieke API-response opnemen. */
      economicFloor: PickupApproachEconomicFloor | null;
      /**
       * INTERN — de aankomsttoeslag die in `price`/`priceCents` is verwerkt
       * (2026-10-10), of `null` wanneer de rit niet op een luchthaven begint.
       * Nooit in de publieke API-response opnemen: de klant ziet uitsluitend
       * één vast eindbedrag, geen losse toeslagregel. Valt BUITEN
       * `rideOnlySinglePriceCents`, zodat de nachttoeslag hem nooit raakt.
       */
      airportArrival: AirportArrivalSurcharge | null;
    }
  | {
      available: false;
      reason: UnavailableReason;
      /** klantzichtbare tekst — v1: altijd "Offerte op aanvraag" */
      message: string;
      /**
       * OOK bij een onbeschikbare offerte gevuld zodra de locaties herkend zijn.
       * Een rit vanaf Schiphol zonder vaste route is nog steeds een luchthavenrit:
       * het vluchtnummer blijft verplicht, anders kan de aankomst niet gevolgd worden.
       */
      airport: AirportContext;
    };

type LocationRow = Pick<
  Tables<"locations">,
  "id" | "slug" | "name" | "active" | "location_type" | "city_id"
>;
type VehicleClassRow = Pick<
  Tables<"vehicle_classes">,
  "id" | "code" | "max_passengers" | "max_luggage" | "active"
>;
type FixedRouteRow = Pick<
  Tables<"fixed_route_prices">,
  | "price"
  | "return_price"
  | "currency"
  | "distance_km"
  | "estimated_duration_min"
  | "vat_rate"
  | "source_label"
  | "valid_from"
  | "active"
>;

// ── Hulpfuncties ─────────────────────────────────────────────────────────────

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function unavailable(
  reason: UnavailableReason,
  airport: AirportContext = NO_AIRPORT
): PricingQuoteResult {
  return { available: false, reason, message: QUOTE_ON_REQUEST_MESSAGE, airport };
}

/**
 * Stabiele, manipulatie-bestendige vingerafdruk van de PRIJSBEPALENDE invoer:
 * genormaliseerde pickup, dropoff, voertuigklasse en enkel/retour. Wordt bij het
 * maken van de offerte in de snapshot opgeslagen en bij het bevestigen van de
 * boeking IDENTIEK herberekend uit de boekingsaanvraag. Verschilt de fingerprint,
 * dan hoort de snapshot niet bij deze rit → de boeking wordt geweigerd. Puur op de
 * ruwe invoer (zelfde bij preview en booking); geen locatie-resolutie nodig.
 */
export function quoteFingerprint(input: {
  pickup: string;
  dropoff: string;
  vehicleClass?: string;
  returnTrip?: boolean;
  departureAt?: string;
  returnDepartureAt?: string;
  product?: DurationProductRequest | null;
}): string {
  const pickup = slugify(input.pickup ?? "");
  const dropoff = slugify(input.dropoff ?? "");
  const cls = slugify(input.vehicleClass ?? DEFAULT_VEHICLE_CLASS) || DEFAULT_VEHICLE_CLASS;
  const ret = input.returnTrip === true ? "retour" : "enkel";
  // Vertrek-instants horen in de vingerafdruk: het nachttarief hangt van de
  // ophaaltijd af, dus een snapshot mag niet worden hergebruikt voor een andere
  // heen- of retourtijd (anders zou een dagprijs een nachtrit kunnen binden).
  const dep = (input.departureAt ?? "").trim();
  const retDep = (input.returnDepartureAt ?? "").trim();
  const parts = [pickup, dropoff, cls, ret, dep, retDep];
  // Duurproduct: type, vorm en duur zijn prijsbepalend. Alleen toegevoegd als er
  // een product is, zodat bestaande vingerafdrukken exact gelijk blijven.
  if (input.product) {
    // Uurproducten zonder vorm (chauffeur blijft) houden "-" als vorm.
    const mode =
      input.product.mode === "drop_and_pick"
        ? "brengen"
        : input.product.type === "day_trip"
          ? "blijft"
          : "-";
    parts.push(`duur:${input.product.type}:${mode}:${Number(input.product.hours)}`);
    // Tweede bestemming is prijsbepalend; alleen toegevoegd als die er is.
    if (input.product.via) parts.push(`via:${slugify(input.product.via)}`);
  }
  return parts.join("|");
}

// ── Publieke service ─────────────────────────────────────────────────────────

/**
 * Levert een prijsofferte voor een rit. In v1 uitsluitend voor vaste routes;
 * al het overige → "offerte op aanvraag". Loggt elke offerte (best-effort).
 */
export async function getPricingQuote(
  input: PricingQuoteInput
): Promise<PricingQuoteResult> {
  const { result, shadow, pickupApproach, routingFailure } = await resolveQuote(input);
  // Loggen mag de offerte nooit blokkeren of laten falen.
  void logQuote(input, result, shadow, pickupApproach, routingFailure).catch(() => {});
  return result;
}

/**
 * Reden waarom de deadhead-shadowberekening voor deze offerte is overgeslagen —
 * uitsluitend informatief voor de log; blokkeert de offerte normaliter nooit.
 *
 * `zone_lookup_unavailable` (2026-08-14, betrouwbaarheidshardening) is de ENE
 * uitzondering: config/allowlist/PDOK zijn allemaal onbeschikbaar (zelfs na de
 * ene retry) VOOR EEN MOGELIJK Eindhoven/Roermond-bestemming — zie
 * `couldPlausiblyBeInZone`. Dan wordt de hele offerte "onzeker" en NIET
 * teruggezet op de lagere basisprijs; de log registreert dat via deze reden,
 * `tryDistanceTariff` geeft `null` terug (→ "Offerte op aanvraag").
 */
type ShadowSkipReason =
  | "missing_config"
  | "load_error"
  | "timeout"
  | "no_service_role_client"
  | "zone_lookup_unavailable";

/**
 * Bovengrens op de tijd die ÉÉN poging van de shadow-berekening (config +
 * high-demand-zones + zone-allowlist laden) aan de offerte mag toevoegen.
 * SHADOW-ONLY: dit begrenst uitsluitend hoelang er per poging op de
 * config/zones gewacht wordt — geen onbeperkt wachten, ook niet bij een
 * tragere of hangende dependency. Bij overschrijding van BEIDE pogingen
 * (zie SHADOW_LOAD_RETRY_TIMEOUT_MS/withRetryOnce) wordt de berekening
 * overgeslagen; de offerte gaat in de meeste gevallen gewoon door met de
 * basisprijs (zie ShadowSkipReason hierboven voor de ene uitzondering).
 */
export const SHADOW_LOAD_TIMEOUT_MS = 400;

/**
 * Budget voor de ENE gerichte retry na een mislukte/trage eerste poging
 * (2026-08-14). Een cold-start-vertraagde eerste query is typisch eenmalig —
 * dezelfde dependency, opnieuw aangeroepen, is op een net-opgestarte
 * serverinstance doorgaans al snel. Aparte, iets ruimere marge dan de eerste
 * poging, zodat een structureel trage/uitgevallen dependency niet eindeloos
 * méér tijd krijgt dan nodig — dit is een POGING, geen tweede volledige
 * wachttijd "voor de zekerheid".
 */
export const SHADOW_LOAD_RETRY_TIMEOUT_MS = 400;

/** Zelfde retry-budget voor de PDOK-woonplaatslookup (los van de Supabase-batch hierboven). */
export const PDOK_ZONE_LOOKUP_RETRY_TIMEOUT_MS = PDOK_ZONE_LOOKUP_TIMEOUT_MS;

/**
 * Uitsluitend een VEILIGHEIDSNET (2026-08-14): de productie-deps begrenzen
 * zichzelf al (withRetryOnce, hierboven), maar een test- of toekomstige
 * aanroeper die dat patroon niet gebruikt mag nooit onbeperkt kunnen laten
 * hangen. Ruim boven het productie-worstcase (2× SHADOW_LOAD_(RETRY_)TIMEOUT_MS
 * = 800ms) zodat een legitieme retry hier nooit doorheen gesneden wordt.
 */
export const SHADOW_LOAD_OUTER_TIMEOUT_MS = 900;

/** Zelfde veiligheidsnet-redenering voor de PDOK-zonepromotiestap (productie-worstcase 1000ms). */
export const PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS = 1100;

class ShadowTimeoutError extends Error {}

/**
 * `pricing_deadhead_config`/`pricing_high_demand_zones` zijn RLS-only zonder
 * publieke policy — de anon-key read-client ziet daar altijd 0 rijen. Deze
 * fout markeert specifiek "geen service-role-client beschikbaar" (ontbrekende
 * SUPABASE_SERVICE_ROLE_KEY), los van een echte queryfout of timeout, zodat de
 * skip-reden in de log diagnosticeerbaar blijft.
 */
export class NoServiceRoleClientError extends Error {}

/** Race tegen een timeout — verwerpt met ShadowTimeoutError zonder de onderliggende promise af te breken. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ShadowTimeoutError(`shadow load exceeded ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Precies ÉÉN gerichte retry (2026-08-14): probeert `load()` opnieuw — een
 * NIEUWE aanroep, niet dezelfde hangende promise opnieuw afwachten — als de
 * eerste poging faalt of `timeoutMs` overschrijdt. De tweede poging krijgt
 * `retryTimeoutMs`. Faalt ook die, dan wordt de LAATSTE fout doorgegeven.
 * Geen onbeperkte retries, geen backoff-lus — exact twee pogingen, altijd
 * begrensd.
 */
export async function withRetryOnce<T>(load: () => Promise<T>, timeoutMs: number, retryTimeoutMs: number): Promise<T> {
  try {
    return await withTimeout(load(), timeoutMs);
  } catch {
    return await withTimeout(load(), retryTimeoutMs);
  }
}

/**
 * Korte-TTL, server-side (module-scope, NOOIT client-side) cache met
 * in-flight-deduplicatie (2026-08-14). Voorkomt twee dingen tegelijk:
 *  1. Herhaalde Supabase-round-trips voor configuratie die zelden verandert
 *     (elke warme aanroep binnen de TTL gebruikt het gecachete resultaat).
 *  2. Een "thundering herd" bij een cold start: meerdere gelijktijdige
 *     offertes op een net-opgestarte instance delen ÉÉN onderliggende load
 *     (`inFlight`) in plaats van elk hun eigen trage aanroep te starten.
 * Een MISLUKTE load wordt NOOIT gecachet (anders zou een tijdelijke storing
 * voor de volledige TTL blijven hangen) — de eerstvolgende aanroep na een
 * mislukking probeert gewoon opnieuw.
 */
export function cachedLoader<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let cached: { value: T; expiresAt: number } | null = null;
  let inFlight: Promise<T> | null = null;
  return function loadCached(): Promise<T> {
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value);
    if (inFlight) return inFlight;
    const attempt = load();
    inFlight = attempt
      .then((value) => {
        cached = { value, expiresAt: Date.now() + ttlMs };
        return value;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}

/**
 * Wat er in `pricing_quote_logs.price_breakdown` terechtkomt. Bij een geslaagde
 * berekening de volledige deadhead-uitkomst; anders een expliciete skip-reden.
 * `null` betekent: deze offerte ging niet via het afstand-tarief (bv. vaste
 * route of "offerte op aanvraag") — dan is er niets om te loggen.
 *
 * `basePrice`/`finalPrice`/`applied` staan op BEIDE varianten: ook bij een
 * skip is precies zichtbaar dat `finalPrice === basePrice` (fail-closed) en
 * waarom. `applied` is uitsluitend `true` wanneer `finalPrice` daadwerkelijk
 * de deadhead-aangepaste `shadowPrice` is — nooit bij `candidateShadowPrice`
 * (die hoort uitsluitend bij classification "unknown" en is per ontwerp nooit
 * `eligibleForActivation`).
 *
 * `zoneEligible` (2026-08-13, hotfix): `classification==='peripheral'` +
 * `eligibleForActivation` ALLEEN is niet langer voldoende om `applied:true`
 * te worden — de bestemming moet bovendien `dropoff.city_id` hebben dat in de
 * expliciete `pricing_deadhead_eligible_zones`-allowlist staat (server-side,
 * datagedreven — zie loadDeadheadZoneAllowlist). Dit voorkomt dat elke
 * willekeurige, al herkenbare stad >80 km buiten high-demand ongewild
 * activeert.
 *
 * Een `shadowSkipped`-entry met `reason:"zone_lookup_unavailable"`
 * (2026-08-14) betekent NIET "offerte ging door met de basisprijs" zoals de
 * andere skip-redenen — die specifieke reden hoort altijd samen met een
 * `unavailable("route_not_fixed")`-resultaat (zie resolveDeadheadPricing).
 */
export type ShadowLogEntry =
  | (ShadowDeadheadResult & { applied: boolean; basePrice: number; finalPrice: number; zoneEligible: boolean })
  | { shadowSkipped: true; reason: ShadowSkipReason; basePrice: number; finalPrice: number };

/** Set van locatie-ids resp. stad-ids die als "high-demand" (nooit perifeer) gelden. */
export type HighDemandZoneIds = {
  locationIds: ReadonlySet<string>;
  cityIds: ReadonlySet<string>;
};

/**
 * Injecteerbare afhankelijkheden van de kern-resolver. Default (productie) is de
 * echte Supabase-read + Google Directions; tests leveren fakes zodat de
 * beslislogica — vaste route leidend, afstand-fallback, retour, offerte-op-aanvraag
 * — zonder database of netwerk bewijsbaar is.
 */
export type ResolveQuoteDeps = {
  findLocation: (raw: string) => Promise<LocationRow | null>;
  findVehicleClass: (code: string) => Promise<VehicleClassRow | null>;
  findFixedRoute: (
    pickupId: string,
    dropoffId: string,
    vehicleClassId: string
  ) => Promise<FixedRouteRow | null>;
  getRoute: (
    origin: string,
    destination: string,
    departureAt?: string,
    /** Optionele, gesaneerde diagnostiek — zie lib/pricing/routing-failure.ts. */
    onFailure?: (failure: RoutingFailure) => void
  ) => Promise<DrivingRoute | null>;
  /**
   * SHADOW-ONLY (geen invloed op `price`). Levert de enige actieve
   * deadhead-config, of `null` als die ontbreekt (of onverhoopt niet eenduidig
   * is) — dan wordt de shadow-berekening overgeslagen, nooit de offerte.
   * Optioneel: ontbreekt deze dep, dan wordt de shadow-berekening overgeslagen.
   */
  loadDeadheadConfig?: () => Promise<DeadheadConfig | null>;
  /**
   * Actieve aankomsttoeslag van de OPHAALLOCATIE (2026-10-10), of `null`
   * wanneer die locatie geen luchthaven is of geen configuratierij heeft.
   * Optioneel: ontbreekt deze dep, dan wordt er geen toeslag toegepast —
   * nooit een stilzwijgende default. Zie lib/pricing/airport-arrival-surcharge.ts.
   */
  loadArrivalSurcharge?: (airportLocationId: string) => Promise<AirportArrivalSurchargeConfig | null>;
  /**
   * Actieve city-level locatie van deze `city_id` (2026-10-15), of `null`.
   * Uitsluitend gebruikt voor de wijk → stad-terugval bij VASTE ROUTES; raakt
   * de algemene locatieresolver niet. Ontbreekt deze dep, dan vindt er geen
   * terugval plaats en blijft het gedrag exact zoals voorheen.
   */
  findCityLocation?: (cityId: string) => Promise<LocationRow | null>;
  /**
   * Ontvangt de gesaneerde routingmislukking uit tryDistanceTariff (2026-10-16),
   * zodat resolveQuoteWith de uiteindelijke reden kan verfijnen. Optioneel:
   * ontbreekt de dep, dan blijft het gedrag exact als voorheen.
   */
  recordRoutingFailure?: (entry: RoutingFailureLogEntry) => void;
  /** SHADOW-ONLY. Geconfigureerde high-demand-bestemmingen (nooit "perifeer"). */
  loadHighDemandZones?: () => Promise<HighDemandZoneIds>;
  /**
   * Expliciete allowlist van stad-ids waarbinnen deadhead-activering is
   * toegestaan, plus de officiële-woonplaats → city_id map voor dezelfde
   * actieve zones (2026-08-13/14, city-wide zonefix — één query, zie
   * loadDeadheadZoneAllowlist). Ontbreekt deze dep, dan wordt NOOIT
   * geactiveerd (fail-closed) — `classification==='peripheral'` alleen is
   * nooit voldoende. Faalt de load (i.p.v. gewoon ontbrekend) voor een
   * mogelijk Eindhoven/Roermond-bestemming, dan wordt de HELE offerte
   * onzeker (zie couldPlausiblyBeInZone) — nooit stilzwijgend de basisprijs.
   */
  loadDeadheadZoneAllowlist?: () => Promise<DeadheadZoneAllowlist>;
  /**
   * SHADOW-ONLY: PDOK-woonplaatslookup voor een onopgeloste, lange
   * bestemming (2026-08-14). `null` = geslaagd, geen relevant document (zekere
   * "geen match"). Een throw = de lookup zelf is mislukt/timed out — dat is
   * NIET hetzelfde als "geen match" en kan de offerte onzeker maken voor een
   * mogelijk Eindhoven/Roermond-bestemming (zie couldPlausiblyBeInZone).
   * Ontbreekt deze dep, dan wordt een onopgeloste bestemming nooit gepromoveerd
   * — exact het gedrag van vóór deze hotfix. Nooit gebruikt voor een bekende,
   * al-opgeloste `LocationRow` (die blijft leidend).
   */
  lookupOfficialWoonplaats?: (address: string) => Promise<string | null>;
  /**
   * SHADOW-ONLY, best-effort side-channel: registreert de shadow-uitkomst van
   * deze offerte voor de caller (resolveQuote → logQuote). Geen effect op
   * `price` of op het geretourneerde PricingQuoteResult.
   */
  recordShadow?: (entry: ShadowLogEntry) => void;

  // ── Pickup-aanrijmodel (2026-08-18) ─────────────────────────────────────────
  /**
   * Enige actieve aanrijmodel-configuratie, of `null` als die ontbreekt (of
   * onverhoopt niet eenduidig is). Ontbreekt deze dep, faalt hij, of levert
   * hij `null` op voor een DYNAMISCHE rit, dan wordt de HELE offerte
   * "Offerte op aanvraag" (fail-closed — in tegenstelling tot het
   * SHADOW-ONLY deadhead-patroon hierboven: dit raakt wél de bindende prijs).
   */
  loadApproachFeeConfig?: () => Promise<ApproachFeeConfig | null>;
  /** Actieve operationele standplaatsen, per slug. */
  loadOperationalBases?: () => Promise<ReadonlyMap<string, OperationalBase>>;
  /** Officiële-gemeentenaam (genormaliseerd) → standplaats-slug, voor alle actieve servicegebieden. */
  loadServiceAreaBaseSlugs?: () => Promise<ReadonlyMap<string, string>>;
  /**
   * PDOK-gemeentelookup voor het PICKUP-adres. `null` = geslaagd, geen
   * relevant document. Een throw = de lookup zelf is mislukt/timed out.
   * Ontbreekt deze dep, dan kan een dynamische rit nooit een servicegebied
   * vaststellen → altijd "Offerte op aanvraag" voor die rit.
   */
  lookupOfficialGemeente?: (address: string) => Promise<string | null>;
  /**
   * INTERN, best-effort side-channel voor het pickup-aanrijmodel — apart van
   * `recordShadow` omdat dit een ANDERE, prijsbepalende component betreft.
   */
  recordPickupApproach?: (entry: PickupApproachLogEntry) => void;
  /**
   * Monitoring 2.0 (2026-11-21), best-effort side-channel: een configuratie-/
   * lookupstoring die deze offerte zijn prijs kostte. Geen effect op de prijs
   * of het resultaat — uitsluitend voor `price_breakdown.infraFailure`.
   */
  recordInfraFailure?: (entry: InfraFailureLogEntry) => void;
};

/** Diagnostiek is nooit fataal: een gooiende recorder mag de offerte niet raken. */
function reportInfraFailure(deps: ResolveQuoteDeps, stage: InfraFailureStage, category: InfraFailureCategory): void {
  try { deps.recordInfraFailure?.({ stage, category }); } catch { /* diagnostiek is nooit fataal */ }
}

function infraCategoryOf(e: unknown): InfraFailureCategory {
  if (e instanceof ShadowTimeoutError) return "timeout";
  if (e instanceof NoServiceRoleClientError) return "no_service_role_client";
  return "load_error";
}

export type OperationalBase = {
  id: string;
  slug: string;
  label: string;
  postcode: string;
  latitude: number;
  longitude: number;
};

/**
 * Korte TTL: deze configuratie verandert in de praktijk hoogstens een paar
 * keer per jaar (nieuwe/aangepaste zone, ander deadhead-percentage) — 60s is
 * ruim genoeg om cold-start-round-trips te vermijden op een warme instance,
 * en kort genoeg dat een wijziging binnen een minuut overal zichtbaar is.
 * Puur server-side (module-scope in dit bestand); nooit naar de client
 * gestuurd, nooit route-/klantgegevens erin (zie DeadheadConfig/HighDemand-
 * ZoneIds/DeadheadZoneAllowlist — geen van drieën bevat iets adres- of
 * persoonsgebonden).
 */
const SHADOW_CONFIG_CACHE_TTL_MS = 60_000;

/**
 * Module-scope gecachete + retryende loaders (2026-08-14). Gedefinieerd
 * vóór hun eerste gebruik in resolveQuote() hieronder, maar ná de
 * onderliggende `loadDeadheadConfig`/`loadHighDemandZones`/
 * `loadDeadheadZoneAllowlist`-functiedeclaraties verderop in dit bestand —
 * dat werkt omdat `function`-declaraties gehoist worden. `createPricingLogClient()`
 * wordt bewust ELKE poging opnieuw aangeroepen (goedkoop, synchroon) in plaats
 * van ook de client zelf te cachen — alleen het QUERYRESULTAAT wordt gecachet.
 */
const cachedLoadDeadheadConfig = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadDeadheadConfig(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

const cachedLoadHighDemandZones = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadHighDemandZones(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

const cachedLoadDeadheadZoneAllowlist = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadDeadheadZoneAllowlist(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

/**
 * PDOK-lookup met precies één retry (2026-08-14) — NIET gecached (hoge
 * cardinaliteit, per-adres; caching zou nauwelijks hits opleveren en zou een
 * adres-sleutel vereisen, wat dichter bij "routegegevens bewaren" komt dan
 * gewenst voor een cache die uitsluitend bedoeld is voor zelden-veranderende
 * configuratie).
 */
function retryingLookupOfficialWoonplaats(address: string): Promise<string | null> {
  return withRetryOnce(
    () => pdokLookupOfficialWoonplaats(address),
    PDOK_ZONE_LOOKUP_TIMEOUT_MS,
    PDOK_ZONE_LOOKUP_RETRY_TIMEOUT_MS
  );
}

/** Zelfde retry-patroon, voor de PICKUP-gemeentelookup (2026-08-18, pickup-aanrijmodel). */
function retryingLookupOfficialGemeente(address: string): Promise<string | null> {
  return withRetryOnce(
    () => pdokLookupOfficialGemeente(address),
    PDOK_GEMEENTE_LOOKUP_TIMEOUT_MS,
    PDOK_GEMEENTE_LOOKUP_TIMEOUT_MS
  );
}

const cachedLoadApproachFeeConfig = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadApproachFeeConfig(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

const cachedLoadArrivalSurcharges = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadArrivalSurcharges(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

const cachedLoadOperationalBases = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadOperationalBases(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

const cachedLoadServiceAreaBaseSlugs = cachedLoader(SHADOW_CONFIG_CACHE_TTL_MS, () =>
  withRetryOnce(
    () => {
      const client = createPricingLogClient();
      if (!client) return Promise.reject(new NoServiceRoleClientError());
      return loadServiceAreaBaseSlugs(client);
    },
    SHADOW_LOAD_TIMEOUT_MS,
    SHADOW_LOAD_RETRY_TIMEOUT_MS
  )
);

/**
 * Prijsvoorbeeld voor de catalogus (bv. /dagtochten) via EXACT dezelfde engine,
 * maar zonder aanvraaglog: een paginaweergave is geen klantaanvraag en mag de
 * funnel- en healthmeting niet vervuilen. Nooit bindend (geen snapshot).
 */
export async function previewQuote(input: PricingQuoteInput): Promise<PricingQuoteResult> {
  return (await resolveQuote(input)).result;
}

async function resolveQuote(input: PricingQuoteInput): Promise<{
  result: PricingQuoteResult;
  shadow: ShadowLogEntry | null;
  pickupApproach: PickupApproachLogEntry | null;
  routingFailure: RoutingFailureLogEntry | null;
}> {
  const supabase = createPricingReadClient();
  if (!supabase) return { result: unavailable("data_unavailable"), shadow: null, pickupApproach: null, routingFailure: null };

  let shadow: ShadowLogEntry | null = null;
  let pickupApproach: PickupApproachLogEntry | null = null;
  // Eerste beslissende routingmislukking (2026-10-16). Blijft null bij een
  // geslaagde offerte of een vaste route.
  let routingFailure: RoutingFailureLogEntry | null = null;
  // Eerste configuratie-/lookupstoring (Monitoring 2.0, 2026-11-21).
  let infraFailure: InfraFailureLogEntry | null = null;
  const deps: ResolveQuoteDeps = {
    findLocation: (raw) => findLocation(supabase, raw),
    findVehicleClass: (code) => findVehicleClass(supabase, code),
    findFixedRoute: (pickupId, dropoffId, vehicleClassId) =>
      findFixedRoute(supabase, pickupId, dropoffId, vehicleClassId),
    // Wijk -> stad-terugval (2026-10-15): zelfde publieke read-client als de
    // overige referentietabellen, geen verhoogde rechten.
    findCityLocation: (cityId) => findCityLocation(supabase, cityId),
    getRoute: getDrivingRoute,
    // SHADOW-ONLY, service-role-only tabellen (pricing_deadhead_config/
    // pricing_high_demand_zones/pricing_deadhead_eligible_zones zijn RLS-only
    // zonder publieke policy — de anon-key `supabase` hierboven ziet daar
    // altijd 0 rijen): elk begrensd, gecached en één keer geretried, zie
    // cachedLoadDeadheadConfig/cachedLoadHighDemandZones/
    // cachedLoadDeadheadZoneAllowlist hierboven. De publieke referentietabellen
    // (locations/vehicle_classes/fixed_route_prices) blijven op de anon-key
    // read-client — geen ongemerkt bredere verhoogde toegang.
    loadDeadheadConfig: cachedLoadDeadheadConfig,
    loadHighDemandZones: cachedLoadHighDemandZones,
    loadDeadheadZoneAllowlist: cachedLoadDeadheadZoneAllowlist,
    lookupOfficialWoonplaats: retryingLookupOfficialWoonplaats,
    recordShadow: (entry) => {
      shadow = entry;
    },
    // Pickup-aanrijmodel (2026-08-18) — zelfde service-role/cache/retry-patroon.
    loadApproachFeeConfig: cachedLoadApproachFeeConfig,
    // Aankomsttoeslag (2026-10-10) — zelfde service-role/cache/retry-patroon.
    // Eén gecachte query voor alle luchthavens; hier alleen de opzoeking.
    loadArrivalSurcharge: async (airportLocationId) =>
      (await cachedLoadArrivalSurcharges()).get(airportLocationId) ?? null,
    loadOperationalBases: cachedLoadOperationalBases,
    loadServiceAreaBaseSlugs: cachedLoadServiceAreaBaseSlugs,
    lookupOfficialGemeente: retryingLookupOfficialGemeente,
    recordPickupApproach: (entry) => {
      pickupApproach = entry;
    },
    recordRoutingFailure: (entry) => {
      if (routingFailure === null) routingFailure = entry;
    },
    recordInfraFailure: (entry) => {
      if (infraFailure === null) infraFailure = entry;
    },
  };
  const result = await resolveQuoteWith(input, deps);
  // Monitoring 2.0: alleen een offerte die daadwerkelijk zonder prijs bleef
  // krijgt het label — zie lib/pricing/infra-failure.ts.
  const infra = infraFailure as InfraFailureLogEntry | null;
  if (infra && !result.available) noteInfraFailure(result, infra);
  return { result, shadow, pickupApproach, routingFailure };
}

/**
 * Kern-resolver met injecteerbare afhankelijkheden (zie ResolveQuoteDeps).
 * Geëxporteerd voor tests; productie loopt via resolveQuote/getPricingQuote.
 */
export async function resolveQuoteWith(
  input: PricingQuoteInput,
  deps: ResolveQuoteDeps
): Promise<PricingQuoteResult> {
  const pickupRaw = (input.pickup ?? "").trim();
  const dropoffRaw = (input.dropoff ?? "").trim();
  if (!pickupRaw || !dropoffRaw) return unavailable("invalid_input");

  const classCode = slugify(input.vehicleClass ?? DEFAULT_VEHICLE_CLASS) || DEFAULT_VEHICLE_CLASS;

  let pickup: LocationRow | null;
  let dropoff: LocationRow | null;
  let vehicleClass: VehicleClassRow | null;
  try {
    [pickup, dropoff, vehicleClass] = await Promise.all([
      deps.findLocation(pickupRaw),
      deps.findLocation(dropoffRaw),
      deps.findVehicleClass(classCode),
    ]);
  } catch {
    return unavailable("data_unavailable");
  }

  // Best-effort luchthavencontext — airportContext is null-veilig. Ook zonder vaste
  // route (of zonder herkende locatie) blijft een Schiphol-rit een luchthavenrit
  // met vluchtnummerplicht.
  const airport = airportContext(pickup, dropoff);

  // Een voertuigklasse is prijsbepalend en moet daarom een actieve rij uit de
  // interne vehicle_classes-catalogus zijn. Zonder deze fail-closed check kon een
  // onbekende code de vaste-routekeuze overslaan en alsnog via Google Directions
  // een bindende afstandsprijs krijgen. De publieke route kiest de klasse zelf;
  // deze check beschermt ook overige/interne callers tegen ongeldige codes.
  if (!vehicleClass) {
    return unavailable(
      classCode === DEFAULT_VEHICLE_CLASS ? "data_unavailable" : "invalid_input",
      airport
    );
  }

  // Duurproduct → één prijsregel (lib/pricing/duration-product.ts) met de
  // bestaande aanrijbasis en routing. Nooit een vaste route of afstand-tarief.
  // Zonder routing (booking-tak zonder snapshot) bestaat er geen duurprijs.
  if (input.product) {
    if (input.allowDistanceTariff === false) return unavailable("route_not_fixed", airport);
    return tryDurationProduct(deps, input, input.product, pickupRaw, dropoffRaw, pickup, dropoff, vehicleClass, airport);
  }

  // Capaciteitscontrole tegen de hierboven gevalideerde, actieve klasse.
  const passengers = input.passengers ?? 1;
  const luggage = input.luggage ?? 0;
  if (passengers > vehicleClass.max_passengers || luggage > vehicleClass.max_luggage) {
    return unavailable("capacity_exceeded", airport);
  }

  // 1. Vaste route = bron van waarheid (klasse is hierboven al gevalideerd).
  if (pickup && dropoff) {
    let fixed: FixedRouteRow | null;
    try {
      // 1a. EXACT herkende locaties hebben altijd voorrang.
      fixed = await deps.findFixedRoute(pickup.id, dropoff.id, vehicleClass.id);

      // 1b. Pas als daarvoor GEEN route bestaat: wijk → eigen stad terugvallen
      //     (2026-10-15). Een adres mét postcode resolvet naar de wijk, terwijl
      //     intercity-tarieven op stadsniveau staan. Uitsluitend `district`
      //     mag terugvallen, uitsluitend naar de EIGEN stad, en per
      //     specificiteitsniveau — city → city als laatste. Zie
      //     lib/pricing/route-fallback.ts. De locatieresolver blijft ongemoeid.
      if (!fixed && deps.findCityLocation) {
        const pickupCity = isFallbackEligible(pickup) ? await deps.findCityLocation(pickup.city_id!) : null;
        const dropoffCity = isFallbackEligible(dropoff) ? await deps.findCityLocation(dropoff.city_id!) : null;

        const levels = buildFallbackLevels({ pickup, dropoff, pickupCity, dropoffCity });
        for (const level of levels) {
          const treffers = [];
          for (const candidate of level) {
            treffers.push({
              route: await deps.findFixedRoute(candidate.pickupId, candidate.dropoffId, vehicleClass.id),
              candidate,
            });
          }
          const outcome = resolveLevel(treffers, (a, b) => a.price === b.price && a.return_price === b.return_price);
          if (outcome.kind === "ambiguous") {
            // Geen willekeurige winnaar: liever geen prijs dan de verkeerde.
            return unavailable("route_fallback_ambiguous", airport);
          }
          if (outcome.kind === "match") {
            fixed = outcome.route;
            break;
          }
        }
      }
    } catch {
      return unavailable("data_unavailable", airport);
    }

    if (fixed) {
      // Vaste route: bewust GEEN homebase-load, GEEN base→pickup-routing, GEEN
      // aanrijcomponent — precies zoals vereist (2026-08-18). `pickupApproach`
      // blijft hier altijd `null`, en resolvePickupApproach() wordt hier nooit
      // aangeroepen (dat gebeurt uitsluitend in tryDistanceTariff hieronder).
      const wantReturn = input.returnTrip === true;
      const returnIsPriced = fixed.return_price !== null;
      const bookedAsReturn = wantReturn && returnIsPriced;

      // ── Aankomsttoeslag (2026-10-10, retoursemantiek vastgelegd) ────────────
      //
      // De toeslag hoort bij het RITDEEL DAT VANAF EEN LUCHTHAVEN VERTREKT, en
      // geldt exact ÉÉNMAAL per boeking:
      //
      //   stad -> luchthaven, enkel     geen toeslag (niets vertrekt er)
      //   luchthaven -> stad, enkel     eenmaal  (het heenritdeel)
      //   stad -> luchthaven -> stad    eenmaal  (het TERUGritdeel vertrekt er)
      //   luchthaven -> stad -> luchthaven  eenmaal  (het HEENritdeel vertrekt er)
      //
      // Daarom: bij een enkele reis telt alleen de pickup; bij een geboekte
      // retour telt ook een luchthaven-DROPOFF, want dan vertrekt de terugrit
      // daar. De toeslag wordt nooit met de retourfactor vermenigvuldigd — hij
      // komt één keer boven op de (al bestaande) retourprijs.
      const arrivalAirportId = airport.pickupIsAirport
        ? pickup.id
        : bookedAsReturn && airport.dropoffIsAirport
          ? dropoff.id
          : null;

      let arrival: AirportArrivalSurcharge | null = null;
      if (arrivalAirportId !== null) {
        let config: AirportArrivalSurchargeConfig | null = null;
        let leesfout = false;
        if (!deps.loadArrivalSurcharge) {
          // Geen service-role-client/dep beschikbaar: niet te onderscheiden van
          // een storing, en dus even fail-closed behandeld wanneer de toeslag
          // verplicht is (zie hieronder).
          leesfout = true;
        } else {
          try {
            config = await deps.loadArrivalSurcharge(arrivalAirportId);
          } catch {
            leesfout = true;
          }
        }

        arrival = resolveArrivalSurcharge({ pickupIsAirport: true, config });

        if (arrival === null && airport.pickupIsAirport) {
          // FAIL-CLOSED — uitsluitend wanneer de rit OP een luchthaven BEGINT.
          // Dat is precies de richting die zonder toeslag te goedkoop bindend
          // zou worden; de gespiegelde basisprijs mag daar nooit stilzwijgend
          // de terugvaloptie zijn.
          return unavailable(
            leesfout ? "airport_arrival_surcharge_unavailable" : "airport_arrival_surcharge_missing",
            airport
          );
        }
        // Een luchthaven-DROPOFF bij een retour valt bewust NIET fail-closed:
        // dat is een bestaande, vandaag al verkochte vertrekroute (Almere ->
        // Schiphol -> Almere). Zonder toeslagconfiguratie blijft die exact zijn
        // huidige prijs houden — zo verandert een code-deploy vóór de
        // migraties geen enkele bestaande prijs. Zie het uitrolplan in de PR.
      }

      const withSurcharge = applyArrivalSurcharge({
        singleCents: eurosToCents(fixed.price),
        returnCents: fixed.return_price === null ? null : eurosToCents(fixed.return_price),
        surcharge: arrival,
        // Alleen een luchthaven-PICKUP maakt het heenritdeel toeslagplichtig.
        appliesToSingle: airport.pickupIsAirport,
      });

      const returnPrice =
        withSurcharge.returnCents === null ? null : Math.round(withSurcharge.returnCents / 100);
      const returnApplied = bookedAsReturn;
      const singlePrice = Math.round(withSurcharge.singleCents / 100);
      const price = returnApplied ? (returnPrice as number) : singlePrice;
      const priceCents = returnApplied
        ? (withSurcharge.returnCents as number)
        : withSurcharge.singleCents;

      return {
        available: true,
        source: "fixed_route_prices",
        price,
        singlePrice,
        returnPrice,
        returnApplied,
        priceCents,
        singlePriceCents: withSurcharge.singleCents,
        returnPriceCents: withSurcharge.returnCents,
        // Vaste route: geen aanrijcomponent. WEL exclusief de aankomsttoeslag —
        // dit is de basis voor de nachttoeslag, en die mag de toeslag (parkeren,
        // monitoring, wachttijd) nooit met 15% ophogen of bij een retour dubbel
        // belasten. Zie airport-arrival-surcharge.ts, eigenschap 3.
        rideOnlySinglePriceCents: eurosToCents(fixed.price),
        currency: "EUR",
        vatRate: fixed.vat_rate,
        distanceKm: fixed.distance_km,
        estimatedDurationMin: fixed.estimated_duration_min,
        vehicleClass: vehicleClass.code,
        route: {
          pickupSlug: pickup.slug,
          dropoffSlug: dropoff.slug,
          label: fixed.source_label,
        },
        isAirportTransfer: airport.isAirportTransfer,
        airport,
        dataSource: "supabase",
        fingerprint: quoteFingerprint(input),
        pickupApproach: null,
        economicFloor: null,
        airportArrival: arrival,
      };
    }
  }

  // 2. Geen vaste route → afstand-tarief (bindende prijs) mits de routing-API een
  //    echte rij-afstand levert. Werkt óók voor vrije adressen die niet in
  //    `locations` staan; Google Directions accepteert vrije-tekstadressen.
  //
  //    OVERSLAAN wanneer allowDistanceTariff === false: de booking-tak zonder
  //    geldige prijs-snapshot mag geen dynamische prijs binden en Google niet
  //    opnieuw aanroepen. Dan valt de rit terug op "offerte op aanvraag".
  // EERSTE beslissende fout wint: de aanrijroute is de eerste Google-aanroep,
  // dus bij een storing is dát de oorzaak. Een latere fout mag die niet
  // overschrijven, anders verschuift de diagnose naar het verkeerde symptoom.
  let eersteFout: RoutingFailureLogEntry | null = null;
  const verzamel = (entry: RoutingFailureLogEntry) => {
    if (eersteFout === null) eersteFout = entry;
    try { deps.recordRoutingFailure?.(entry); } catch { /* diagnostiek is nooit fataal */ }
  };
  // Diagnostiek (2026-11-19): onthoud waarom het aanrijmodel een offerte gaf,
  // zodat de quote-log "buiten servicegebied" niet als "onbekende locatie" toont.
  let aanrijUitkomst: PickupApproachLogEntry | null = null;
  const noteerAanrij = (entry: PickupApproachLogEntry) => {
    aanrijUitkomst = entry;
    try { deps.recordPickupApproach?.(entry); } catch { /* diagnostiek is nooit fataal */ }
  };

  if (input.allowDistanceTariff !== false) {
    const byDistance = await tryDistanceTariff(
      { ...deps, recordRoutingFailure: verzamel, recordPickupApproach: noteerAanrij },
      input,
      // Kale stationsnamen eerst kwalificeren met woonplaats (zie qualifyStationInput).
      qualifyStationInput(pickupRaw),
      qualifyStationInput(dropoffRaw),
      pickup,
      dropoff,
      vehicleClass,
      airport
    );
    if (byDistance) return byDistance;
  }

  // 3. Niets bruikbaars → offerte op aanvraag. De reden hangt af van wat ontbrak.
  //
  // VOLGORDE (2026-11-19): de werkelijke oorzaak gaat vóór "onbekende locatie".
  // Vóór deze wijziging gaf elk vrij adres (pickup of dropoff niet in
  // `locations`) `unknown_location`, óók als het afstand-tarief faalde door een
  // routingstoring of een pickup buiten het servicegebied. Daardoor bleef een
  // geweigerde Google-sleutel van 8 september tot november onzichtbaar. De klant
  // ziet in alle gevallen dezelfde tekst; alleen de interne reden verandert.
  //
  // Onderscheid (2026-10-16): "er bestaat geen route" versus "de routingdienst
  // was onbereikbaar".
  const fout = eersteFout as RoutingFailureLogEntry | null;
  if (fout && fout.category !== "routing_no_route") {
    return unavailable(`routing_unavailable:${fout.category}`, airport);
  }
  const aanrij = aanrijUitkomst as PickupApproachLogEntry | null;
  if (aanrij && aanrij.outcome === "offer_on_request") {
    if (aanrij.reason === "unassigned_service_area") return unavailable("outside_service_area", airport);
    if (aanrij.reason === "beyond_max_approach_km") return unavailable("beyond_max_approach", airport);
  }
  if (!pickup || !dropoff) return unavailable("unknown_location", airport);
  return unavailable("route_not_fixed", airport);
}

/**
 * Afstand-tarief fallback (BINDENDE prijs). Vraagt de werkelijke rij-afstand +
 * rijtijd op bij de routing-API en rekent die door met het door de eigenaar
 * goedgekeurde cost-plus-tarief (distance-tariff.ts). Retourneert `null` als de
 * routing niets bruikbaars oplevert (geen key, fout, of onbekende route) — de
 * caller valt dan terug op "offerte op aanvraag".
 *
 * Retour = 2× de enkele rit. Operationeel is een retour twee ritten; dit is een
 * bewuste, door de eigenaar aanpasbare aanname. Er wordt hier GEEN retour-
 * kortingsbeleid verzonnen.
 */
async function tryDistanceTariff(
  deps: ResolveQuoteDeps,
  input: PricingQuoteInput,
  pickupRaw: string,
  dropoffRaw: string,
  pickup: LocationRow | null,
  dropoff: LocationRow | null,
  vehicleClass: VehicleClassRow,
  airport: AirportContext
): Promise<PricingQuoteResult | null> {
  // Pickup-aanrijmodel (2026-08-18) — EERST: servicegebied/routing/config,
  // vóór de passagiersroute (bespaart een onnodige Google-aanroep wanneer de
  // pickup toch al buiten elk servicegebied valt). Landelijke beperking,
  // expliciet bevestigd door de eigenaar: een pickup buiten de twee
  // servicegebieden — of boven de maximale aanrijafstand, of bij een
  // config-/routingstoring — levert GEEN dynamische prijs op. De hele
  // offerte valt terug op "Offerte op aanvraag" via de bestaande,
  // ongewijzigde unavailable-plumbing in resolveQuoteWith (return null hier).
  const approach = await resolvePickupApproach(deps, pickupRaw, input.departureAt);
  if (approach.outcome === "offer_on_request") return null;

  // Diagnostiek (2026-10-16): leg vast WAAROM er geen route kwam, zodat een
  // onbereikbare routingdienst niet langer als "geen vaste route" verschijnt.
  // Dit verandert geen enkele prijs; bij elke mislukking blijft het resultaat
  // `null` en valt de offerte fail-closed terug op "Offerte op aanvraag".
  const route = await deps.getRoute(pickupRaw, dropoffRaw, input.departureAt, (f) => {
    // Seam-guard: dat de productie-getRoute zijn callback afvangt is een
    // eigenschap van DIE implementatie, niet van deze aanroep. Een
    // geïnjecteerde of later gewijzigde getRoute mag een offerte nooit breken.
    try { deps.recordRoutingFailure?.(toLogEntry("passenger_route", f)); } catch { /* diagnostiek is nooit fataal */ }
  });
  if (!route) return null;

  // Basisprijs — ALTIJD berekend uit de enkele-reisafstand (route.distanceKm/
  // durationMin komen rechtstreeks van Google, nooit al verdubbeld voor een
  // retour). Dit blijft de bindende prijs zodra deadhead niet van toepassing
  // is of de berekening om welke reden dan ook faalt (fail-closed).
  const basePrice = priceFromDistance(route.distanceKm, route.durationMin);

  // Deadhead-model: past de enkele-reisprijs uitsluitend aan wanneer de
  // bestaande, ongewijzigde classificatie/berekening `eligibleForActivation`
  // + een geldige `shadowPrice` oplevert. `single` wordt hier ÉÉN keer bepaald
  // en pas daarna (hieronder) x2 voor een retour — exact hetzelfde
  // vermenigvuldigingspatroon als de bestaande retourprijs altijd al had, dus
  // geen dubbele toeslag: de retourrit is en blijft "2× de (eventueel
  // deadhead-aangepaste) enkele prijs", nooit een aparte tweede berekening.
  //
  // `indeterminate` (2026-08-14, betrouwbaarheidshardening): de zonestatus van
  // een MOGELIJK Eindhoven/Roermond-bestemming kon niet betrouwbaar worden
  // vastgesteld (config/allowlist/PDOK allemaal onbeschikbaar, zelfs na retry).
  // Dan wordt deze rit NOOIT bindend tegen de basisprijs verkocht — de hele
  // offerte valt terug op "Offerte op aanvraag" via de bestaande, ongewijzigde
  // unavailable-plumbing in resolveQuoteWith (geen aparte snapshot-/
  // boekingscode nodig: die loopt uitsluitend bij `available === true`).
  const outcome = await resolveDeadheadPricing(deps, dropoff, dropoffRaw, route.distanceKm, route.durationMin, basePrice);
  if ("indeterminate" in outcome) return null;
  const x = outcome.price; // enkele-reisprijs vóór aanrijcomponent (evt. deadhead-aangepast), hele euro's

  // Cent-precisie (2026-08-18): de aanrijcomponent wordt ÉÉNMAAL, hierboven in
  // resolvePickupApproach()/computeApproachFee(), afgerond op hele centen.
  // Vanaf hier uitsluitend optellen in centen — nooit opnieuw afronden of in
  // euro's terugrekenen vóór het einde. Retour = 2× X (de enkele-reisprijs
  // vóór aanrijcomponent) + de aanrijcomponent ÉÉNMAAL — nooit verdubbeld.
  const xCentsRaw = eurosToCents(x);

  // Economische prijsbodem (2026-08-19, hotfix): een aanrijrit mag nooit
  // goedkoper zijn dan dezelfde bestemming vanuit een vergelijkbare, al
  // bestaande vaste route vanaf de standplaats zelf. Werkt UITSLUITEND op X
  // (vóór de aanrijcomponent) — de component wordt hierna, zoals altijd,
  // exact éénmaal opgeteld, dus dit blijft algebraïsch identiek aan
  // max(X+component, referentie+component). Alles stroomafwaarts
  // (nachttoeslag op rideOnlySinglePriceCents, retour = 2×X+component) werkt
  // hierdoor automatisch correct met de GEFLOORDE X — geen aparte
  // nachtberekening, geen dubbele toeslag, geen aparte retourformule nodig.
  let xCents = xCentsRaw;
  let economicFloor: PickupApproachEconomicFloor | null = null;
  const floorReference = await resolveEconomicFloorReferenceCents(
    deps,
    approach.base,
    approach.breakdown.serviceAreaGemeente,
    dropoff,
    vehicleClass
  );
  if (floorReference) {
    const floorApplied = floorReference.referencePriceCents > xCentsRaw;
    xCents = Math.max(xCentsRaw, floorReference.referencePriceCents);
    economicFloor = {
      referenceLocationSlug: floorReference.referenceLocationSlug,
      referencePriceCents: floorReference.referencePriceCents,
      originalRidePriceCents: xCentsRaw,
      flooredRidePriceCents: xCents,
      floorApplied,
    };
  }

  const approachComponentCents = approach.breakdown.customerComponentCents;
  const singleCents = xCents + approachComponentCents;
  const returnCentsRaw = xCents * 2 + approachComponentCents;
  const single = Math.round(singleCents / 100);
  const returnPrice = Math.round(returnCentsRaw / 100);
  const returnApplied = input.returnTrip === true;
  const price = returnApplied ? returnPrice : single;
  const priceCents = returnApplied ? returnCentsRaw : singleCents;

  return {
    available: true,
    source: "distance_tariff",
    price,
    singlePrice: single,
    returnPrice,
    returnApplied,
    priceCents,
    singlePriceCents: singleCents,
    returnPriceCents: returnCentsRaw,
    // Uitsluitend de passagiersrit (evt. deadhead-aangepast), EXCLUSIEF de
    // aanrijcomponent — zie het uitgebreide veldcommentaar bij
    // PricingQuoteResult. Gebruikt door snapshot.ts voor PR #19's bestaande
    // nachttoeslag, zodat die nooit ongemerkt ook de aanrijcomponent belast.
    rideOnlySinglePriceCents: xCents,
    currency: "EUR",
    vatRate: DEFAULT_DISTANCE_TARIFF.vatRate,
    distanceKm: route.distanceKm,
    estimatedDurationMin: route.durationMin,
    vehicleClass: vehicleClass.code,
    route: {
      pickupSlug: pickup?.slug ?? slugify(pickupRaw),
      dropoffSlug: dropoff?.slug ?? slugify(dropoffRaw),
      label: null,
    },
    isAirportTransfer: airport.isAirportTransfer,
    airport,
    dataSource: "routing",
    fingerprint: quoteFingerprint(input),
    pickupApproach: approach.breakdown,
    economicFloor,
    // Afstand-tarief: een luchthaven-pickup bereikt deze tak vandaag nooit
    // (resolvePickupApproach keert eerder terug met offer_on_request omdat
    // Haarlemmermeer/Rotterdam-luchthaven buiten elk servicegebied valt). Blijft
    // daarom bewust `null` — de aankomsttoeslag hoort uitsluitend bij een
    // gespiegelde VASTE route, waar de basisprijs de heenprijs is.
    airportArrival: null,
  };
}

/**
 * Officiële PDOK-gemeentenamen waarvoor de economische prijsbodem geldt
 * (2026-08-19, audit-correctie). Basis "almere" bedient ook Almere zelf en
 * Lelystad — een rit die AL vanuit Almere/Lelystad vertrekt is geen
 * "verder-weg-dan-de-standplaats"-geval en mag deze bodem dus nooit krijgen.
 * Bewust een EXACTE gemeente-set (geen substring-/prefixmatch): dezelfde
 * normalisatie (`normalizeGemeenteNaam`) als de rest van het aanrijmodel.
 */
const GOOI_ECONOMIC_FLOOR_GEMEENTEN = new Set(
  ["Blaricum", "Eemnes", "Gooise Meren", "Hilversum", "Huizen", "Laren"].map(normalizeGemeenteNaam)
);

/**
 * Economische-prijsbodem-referentie (2026-08-19, hotfix; scope gecorrigeerd
 * 2026-08-19 na audit): zoekt de vaste route van "de locatie waarnaar de
 * standplaats-postcode zelf resolveert" naar dezelfde bestemming/
 * voertuigklasse — bv. voor basis Almere (1361BP) is dat de vaste route
 * "almere-poort" → bestemming. Bewust GEEN hardcoded bedrag: uitsluitend de
 * bestaande `fixed_route_prices`-catalogus, via dezelfde `findLocation`/
 * `findFixedRoute`-deps als de rest van deze module.
 *
 * Scope: UITSLUITEND wanneer de al-bepaalde `serviceAreaGemeente` (uit
 * resolvePickupApproach — GEEN nieuwe PDOK-call) exact één van de zes Gooi-
 * gemeenten is (GOOI_ECONOMIC_FLOOR_GEMEENTEN). `base.slug === "almere"`
 * alleen is te breed: die basis bedient ook Almere zelf en Lelystad, die
 * hier expliciet buiten blijven. `base` wordt uitsluitend nog gebruikt om de
 * standplaats-referentielocatie (1361BP → almere-poort) op te zoeken.
 *
 * `null` (verkeerde/ontbrekende gemeente, geen vergelijkbare vaste route,
 * geen bekende bestemming/voertuigklasse, of storing) → de bestaande
 * dynamische formule blijft ongewijzigd gelden, exact zoals vereist.
 */
async function resolveEconomicFloorReferenceCents(
  deps: ResolveQuoteDeps,
  base: OperationalBase,
  serviceAreaGemeente: string,
  dropoff: LocationRow | null,
  vehicleClass: VehicleClassRow | null
): Promise<{ referencePriceCents: number; referenceLocationSlug: string } | null> {
  if (!GOOI_ECONOMIC_FLOOR_GEMEENTEN.has(normalizeGemeenteNaam(serviceAreaGemeente))) return null;
  if (!dropoff || !vehicleClass) return null;

  let baseLocation: LocationRow | null;
  try {
    baseLocation = await deps.findLocation(`${base.postcode} ${base.label}`);
  } catch {
    return null;
  }
  if (!baseLocation) return null;

  let fixed: FixedRouteRow | null;
  try {
    fixed = await deps.findFixedRoute(baseLocation.id, dropoff.id, vehicleClass.id);
  } catch {
    return null;
  }
  if (!fixed) return null;

  return { referencePriceCents: eurosToCents(fixed.price), referenceLocationSlug: baseLocation.slug };
}

/** Uitkomst van resolvePickupApproach — zie de toelichting bij de aanroep in tryDistanceTariff. */
/**
 * Duurproduct prijzen. Ritdelen komen uit de bestaande routing:
 *   standplaats → ophaaladres (aanrijbasis via resolvePickupApproach, dus ook
 *   het servicegebied), ophaaladres → bestemming, bestemming → standplaats
 *   (brengen/ophalen), ophaaladres → standplaats (lege terugweg).
 * Een toekomstige, nog niet geboekte rit telt nooit mee.
 */
async function tryDurationProduct(
  deps: ResolveQuoteDeps,
  input: PricingQuoteInput,
  product: DurationProductRequest,
  pickupRaw: string,
  dropoffRaw: string,
  pickup: LocationRow | null,
  dropoff: LocationRow | null,
  vehicleClass: VehicleClassRow,
  airport: AirportContext
): Promise<PricingQuoteResult> {
  const rates = readDurationRates();
  if (!rates) return unavailable("duration_not_configured", airport);
  const hours = Number(product.hours);
  if (!Number.isFinite(hours) || hours <= 0 || Math.round(hours * 2) !== hours * 2) {
    return unavailable("invalid_input", airport);
  }
  const passengers = input.passengers ?? 1;
  if (!Number.isInteger(passengers) || passengers < 1) return unavailable("invalid_input", airport);
  if (passengers > vehicleClass.max_passengers) return unavailable("capacity_exceeded", airport);

  const pickupRoutable = qualifyStationInput(pickupRaw);
  const approach = await resolvePickupApproach(deps, pickupRoutable, input.departureAt);
  if (approach.outcome !== "applied") {
    if (approach.reason === "unassigned_service_area") return unavailable("outside_service_area", airport);
    if (approach.reason === "beyond_max_approach_km") return unavailable("beyond_max_approach", airport);
    return unavailable("routing_unavailable:duration_approach", airport);
  }
  const baseAddress = `${approach.base.postcode} ${approach.base.label}`;
  const route = (from: string, to: string) =>
    deps.getRoute(from, to, input.departureAt, (f) => {
      try { deps.recordRoutingFailure?.(toLogEntry("duration_product", f)); } catch { /* nooit fataal */ }
    });

  let outbound: { km: number; min: number } | undefined;
  let destinationToBase: { km: number; min: number } | undefined;
  let intermediate: { km: number; min: number } | undefined;
  let inbound: { km: number; min: number } | undefined;
  let secondDestinationToBase: { km: number; min: number } | undefined;
  // Een bestemming hoort bij elke dagtocht en bij brengen en ophalen; een
  // uurdienst waarbij de chauffeur blijft eindigt op het ophaaladres.
  const hasDestination = product.type === "day_trip" || product.mode === "drop_and_pick";
  if (hasDestination) {
    if (slugify(dropoffRaw) === slugify(pickupRaw)) return unavailable("invalid_input", airport);
    const dropoffRoutable = qualifyStationInput(dropoffRaw);
    // Bestemming moet in Nederland liggen: geen terugval op Nederlandse btw.
    if (!deps.lookupOfficialGemeente) return unavailable("routing_unavailable:duration_destination", airport);
    let destinationGemeente: string | null;
    try {
      destinationGemeente = await withTimeout(
        deps.lookupOfficialGemeente(dropoffRoutable),
        PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS
      );
    } catch {
      return unavailable("routing_unavailable:duration_destination", airport);
    }
    if (!destinationGemeente) return unavailable("duration_outside_nl", airport);
    const [out, back] = await Promise.all([
      route(pickupRoutable, dropoffRoutable),
      route(dropoffRoutable, baseAddress),
    ]);
    if (!out || !back) return unavailable("routing_unavailable:duration_route", airport);
    outbound = { km: out.distanceKm, min: out.durationMin };
    destinationToBase = { km: back.distanceKm, min: back.durationMin };

    // Tweede bestemming: ook in Nederland, en alle extra ritdelen gerouteerd.
    if (product.via) {
      if (product.type !== "day_trip") return unavailable("invalid_input", airport);
      const viaRoutable = qualifyStationInput(product.via);
      if (slugify(product.via) === slugify(dropoffRaw)) return unavailable("invalid_input", airport);
      let viaGemeente: string | null;
      try {
        viaGemeente = await withTimeout(deps.lookupOfficialGemeente(viaRoutable), PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS);
      } catch {
        return unavailable("routing_unavailable:duration_destination", airport);
      }
      if (!viaGemeente) return unavailable("duration_outside_nl", airport);
      const [mid, inb, viaBack] = await Promise.all([
        route(dropoffRoutable, viaRoutable),
        route(viaRoutable, pickupRoutable),
        route(viaRoutable, baseAddress),
      ]);
      if (!mid || !inb || !viaBack) return unavailable("routing_unavailable:duration_route", airport);
      intermediate = { km: mid.distanceKm, min: mid.durationMin };
      inbound = { km: inb.distanceKm, min: inb.durationMin };
      secondDestinationToBase = { km: viaBack.distanceKm, min: viaBack.durationMin };
    }
  } else if (product.via) {
    return unavailable("invalid_input", airport);
  }
  const home = await route(pickupRoutable, baseAddress);
  if (!home) return unavailable("routing_unavailable:duration_route", airport);

  const q = quoteDurationProduct(
    {
      type: product.type,
      mode: product.mode,
      hours,
      approach: { km: approach.breakdown.distanceKm, min: approach.breakdown.durationMin },
      outbound,
      destinationToBase,
      intermediate,
      inbound,
      secondDestinationToBase,
      returnToBase: { km: home.distanceKm, min: home.durationMin },
      passengers,
      vatRate: DEFAULT_DISTANCE_TARIFF.vatRate,
    },
    rates
  );
  if (!q.available) {
    if (q.reason === "capacity_exceeded") return unavailable("capacity_exceeded", airport);
    if (q.reason === "too_long") return unavailable("duration_too_long", airport);
    if (q.reason === "not_configured") return unavailable("duration_not_configured", airport);
    return unavailable("invalid_input", airport);
  }

  const euros = Math.round(q.priceCents / 100);
  // Uurdienst: opgehoogd naar de minimale dienstduur; verblijf blijft zoals gekozen.
  const servedHours = hasDestination ? hours : Math.max(hours, q.minimumHours);
  return {
    available: true,
    source: "duration_product",
    durationProduct: {
      type: q.type,
      mode: q.mode,
      hours: servedHours,
      stayHours: q.stayHours,
      customerServiceHours: q.customerServiceHours,
      minimumHours: q.minimumHours,
      extraHourPriceCents: q.extraHourPriceCents,
      betweenLegs: q.betweenLegs,
      via: product.via ?? null,
    },
    price: euros,
    singlePrice: euros,
    returnPrice: null,
    returnApplied: false,
    priceCents: q.priceCents,
    singlePriceCents: q.priceCents,
    returnPriceCents: null,
    // Geen nachttoeslag op een duurproduct: de prijs volgt uit gewerkte uren.
    rideOnlySinglePriceCents: 0,
    currency: "EUR",
    vatRate: DEFAULT_DISTANCE_TARIFF.vatRate,
    distanceKm: q.totalKm,
    estimatedDurationMin: Math.round(q.customerServiceHours * 60),
    vehicleClass: vehicleClass.code,
    route: {
      pickupSlug: pickup?.slug ?? slugify(pickupRaw),
      dropoffSlug: dropoff?.slug ?? slugify(dropoffRaw),
      label: null,
    },
    isAirportTransfer: airport.isAirportTransfer,
    airport,
    dataSource: "routing",
    // De vingerafdruk bevat de GELEVERDE duur (opgehoogd naar het minimum), zodat
    // de boeking exact die duur moet meesturen.
    fingerprint: quoteFingerprint({ ...input, product: { ...product, hours: servedHours } }),
    pickupApproach: null,
    economicFloor: null,
    airportArrival: null,
  };
}

type PickupApproachOutcome =
  // `base` (2026-08-19, hotfix): de volledige standplaats, niet alleen
  // baseId/baseSlug — tryDistanceTariff heeft `base.postcode`/`base.label`
  // nodig voor de economische-prijsbodem-referentielookup, zonder de
  // standplaatsen-Map een tweede keer te laden.
  | { outcome: "applied"; breakdown: PickupApproachBreakdown; base: OperationalBase }
  | {
      outcome: "offer_on_request";
      reason: "beyond_max_approach_km" | "unassigned_service_area" | "config_or_routing_unavailable";
    };

/**
 * Bepaalt het servicegebied van de pickup (via de officiële PDOK-gemeente),
 * routeert T4XI-standplaats → pickup, en berekent de aanrijcomponent
 * (2026-08-18). FAIL-CLOSED, in tegenstelling tot het SHADOW-ONLY
 * deadhead-patroon hierboven: dit raakt de bindende prijs, dus ontbrekende
 * config/bases/servicegebieden, een storing, of een pickup buiten elk
 * servicegebied levert altijd `offer_on_request` op — nooit stilzwijgend de
 * basisprijs zonder aanrijcomponent.
 */
async function resolvePickupApproach(
  deps: ResolveQuoteDeps,
  pickupRaw: string,
  departureAt: string | undefined
): Promise<PickupApproachOutcome> {
  const log = (entry: PickupApproachLogEntry) => deps.recordPickupApproach?.(entry);
  const offer = (reason: "beyond_max_approach_km" | "unassigned_service_area" | "config_or_routing_unavailable"): PickupApproachOutcome => {
    const outcome: PickupApproachOutcome = { outcome: "offer_on_request", reason };
    log(outcome);
    return outcome;
  };

  if (
    !deps.loadApproachFeeConfig ||
    !deps.loadOperationalBases ||
    !deps.loadServiceAreaBaseSlugs ||
    !deps.lookupOfficialGemeente
  ) {
    return offer("config_or_routing_unavailable");
  }

  let config: ApproachFeeConfig | null;
  let bases: ReadonlyMap<string, OperationalBase>;
  let baseSlugByGemeente: ReadonlyMap<string, string>;
  try {
    // Parallel laden, begrensd door SHADOW_LOAD_OUTER_TIMEOUT_MS als uiterst
    // veiligheidsnet — de productie-deps (cachedLoad*) begrenzen en retryen
    // zichzelf al ruim binnen dat net.
    [config, bases, baseSlugByGemeente] = await withTimeout(
      Promise.all([deps.loadApproachFeeConfig(), deps.loadOperationalBases(), deps.loadServiceAreaBaseSlugs()]),
      SHADOW_LOAD_OUTER_TIMEOUT_MS
    );
  } catch (e) {
    // Monitoring 2.0: dit is een configuratiestoring, geen onbekende locatie.
    reportInfraFailure(deps, "pickup_approach_config", infraCategoryOf(e));
    return offer("config_or_routing_unavailable");
  }
  if (!config) {
    reportInfraFailure(deps, "pickup_approach_config", "missing_config");
    return offer("config_or_routing_unavailable");
  }

  let gemeente: string | null;
  try {
    gemeente = await withTimeout(deps.lookupOfficialGemeente(pickupRaw), PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS);
  } catch (e) {
    reportInfraFailure(deps, "pickup_gemeente_lookup", infraCategoryOf(e));
    return offer("config_or_routing_unavailable");
  }
  if (!gemeente) return offer("unassigned_service_area");

  const baseSlug = resolveBaseIdForGemeente(gemeente, baseSlugByGemeente);
  if (!baseSlug) return offer("unassigned_service_area");
  const base = bases.get(baseSlug);
  if (!base) {
    reportInfraFailure(deps, "pickup_approach_config", "missing_config");
    return offer("config_or_routing_unavailable");
  }

  // Dit is de EERSTE Google-aanroep in het quotepad — bij een routingstoring
  // faalt deze dus vóór de passagiersroute. De mislukking wordt daarom ook hier
  // gemeld, anders zou een storing nog steeds als "geen vaste route"
  // verschijnen (2026-10-16).
  const baseRoute = await deps.getRoute(
    `${base.postcode} ${base.label}`,
    pickupRaw,
    departureAt,
    (f) => {
      try { deps.recordRoutingFailure?.(toLogEntry("pickup_approach", f)); } catch { /* diagnostiek is nooit fataal */ }
    }
  );
  if (!baseRoute) return offer("config_or_routing_unavailable");

  const fee = computeApproachFee({ distanceKm: baseRoute.distanceKm, durationMin: baseRoute.durationMin, config });
  if (fee.status === "offer_on_request") return offer("beyond_max_approach_km");

  // Nachtpremie (2026-08-19, optie B) — uitsluitend bepaald door de
  // OORSPRONKELIJKE pickup-tijd (`departureAt`, de parameter van deze
  // functie — nooit een retourtijd; tryDistanceTariff geeft hier altijd
  // `input.departureAt` door, nooit `input.returnDepartureAt`). Toegepast op
  // de REEDS DAG-GECAPTE component — de €25-dagcap zelf verandert niet.
  // Berekend hier, ÉÉNMAAL, binnen dezelfde base→pickup-routingaanroep en
  // servicegebiedlookup hierboven — geen tweede aanroep van beide nodig, ook
  // niet bij een retour (tryDistanceTariff roept resolvePickupApproach zelf
  // al maar éénmaal aan per offerte).
  const isNightPickup = isNightTariff(departureAt);
  const approachNightPremiumCents = isNightPickup ? computeApproachNightPremiumCents(fee.customerComponentCents) : 0;

  const breakdown: PickupApproachBreakdown = {
    baseId: base.id,
    baseSlug: base.slug,
    serviceAreaGemeente: gemeente,
    distanceKm: baseRoute.distanceKm,
    durationMin: baseRoute.durationMin,
    referenceCents: fee.referenceCents,
    exemptionFactor: fee.exemptionFactor,
    customerSharePct: config.customerSharePct,
    customerComponentBeforeCapCents: fee.customerComponentBeforeCapCents,
    customerComponentCents: fee.customerComponentCents,
    capped: fee.capped,
    t4xiAbsorbedReferenceCents: fee.t4xiAbsorbedReferenceCents,
    isNightPickup,
    approachNightPremiumCents,
    totalPickupContributionCents: fee.customerComponentCents + approachNightPremiumCents,
  };
  log({ ...breakdown, outcome: "applied", finalPriceCents: fee.customerComponentCents + approachNightPremiumCents });
  return { outcome: "applied", breakdown, base };
}

/** Uitkomst van resolveDeadheadPricing — zie de indeterminate-toelichting bij de aanroep in tryDistanceTariff. */
type DeadheadPricingOutcome = { price: number } | { indeterminate: true };

/**
 * Bepaalt de daadwerkelijk toe te passen enkele-reisprijs. Roept de bestaande,
 * ongewijzigde classificatie/berekening aan (`classifyDestination` +
 * `computeShadowDeadhead`) en past `shadowPrice` uitsluitend toe wanneer
 * `eligibleForActivation === true`, `shadowPrice` een geldig, positief getal
 * is, ÉN de bestemming (`dropoff.city_id`) in de expliciete
 * deadhead-eligible-zone-allowlist staat (2026-08-13, hotfix — zie
 * loadDeadheadZoneAllowlist). `classification==='peripheral'` alleen is dus
 * NOOIT meer voldoende: een reeds herkenbare, willekeurige stad >80 km buiten
 * high-demand die niet expliciet in de allowlist staat, activeert niet.
 *
 * In de meeste storingsgevallen — "unknown" (waar nooit `candidateShadowPrice`
 * wordt gebruikt), niet-toegestane zone, ontbrekende service-role-client,
 * queryfout of timeout ná de ene retry — blijft `{price: basePrice}` de
 * bindende uitkomst. UITZONDERING (2026-08-14): faalt de zone-autoriteit
 * (config/allowlist/PDOK) structureel VOOR EEN MOGELIJK Eindhoven/Roermond-
 * bestemming (zie couldPlausiblyBeInZone), dan is de uitkomst
 * `{indeterminate: true}` — de caller MAG dan nooit de basisprijs binden.
 */
async function resolveDeadheadPricing(
  deps: ResolveQuoteDeps,
  dropoff: LocationRow | null,
  dropoffRaw: string,
  distanceKm: number,
  durationMin: number,
  basePrice: number
): Promise<DeadheadPricingOutcome> {
  const log = (entry: ShadowLogEntry) => deps.recordShadow?.(entry);
  const dropoffForPlausibility = dropoff ? { city_id: dropoff.city_id } : null;

  if (!deps.loadDeadheadConfig || !deps.loadHighDemandZones || !deps.loadDeadheadZoneAllowlist) {
    return { price: basePrice };
  }

  let config: DeadheadConfig | null;
  let zones: HighDemandZoneIds;
  let allowlist: DeadheadZoneAllowlist;
  try {
    // Parallel laden (geen serieel wachten), begrensd door
    // SHADOW_LOAD_OUTER_TIMEOUT_MS als uiterst veiligheidsnet — de productie-
    // deps begrenzen (en retryen) zichzelf al ruim binnen dat net, zie
    // cachedLoadDeadheadConfig/cachedLoadHighDemandZones/
    // cachedLoadDeadheadZoneAllowlist. De externe PDOK-lookup hieronder loopt
    // bewust NIET in dezelfde Promise.all: apart systeem, eigen begrenzing.
    [config, zones, allowlist] = await withTimeout(
      Promise.all([deps.loadDeadheadConfig(), deps.loadHighDemandZones(), deps.loadDeadheadZoneAllowlist()]),
      SHADOW_LOAD_OUTER_TIMEOUT_MS
    );
  } catch (e) {
    // De zone-autoriteit zelf is onbereikbaar (zelfs na de ingebouwde retry).
    // Voor een bestemming die aantoonbaar NIET Eindhoven/Roermond zou kunnen
    // zijn (of te kort voor de drempel) blijft de basisprijs veilig — die
    // bestemming zou toch nooit geactiveerd hebben. Voor een MOGELIJKE
    // Eindhoven/Roermond-bestemming (couldPlausiblyBeInZone) mag deze
    // onzekerheid nooit stilzwijgend de lage basisprijs opleveren.
    const reason: ShadowSkipReason =
      e instanceof ShadowTimeoutError ? "timeout" : e instanceof NoServiceRoleClientError ? "no_service_role_client" : "load_error";
    if (
      couldPlausiblyBeInZone(dropoffForPlausibility, dropoffRaw) &&
      distanceKm > PLAUSIBLE_ZONE_MIN_DISTANCE_KM_FLOOR
    ) {
      reportInfraFailure(deps, "deadhead_zone_config", infraCategoryOf(e));
      log({ shadowSkipped: true, reason: "zone_lookup_unavailable", basePrice, finalPrice: basePrice });
      return { indeterminate: true };
    }
    log({ shadowSkipped: true, reason, basePrice, finalPrice: basePrice });
    return { price: basePrice };
  }

  if (!config) {
    // Expliciet 0 (of >1, defensief) actieve configrijen — een bewuste,
    // operationele "uitgeschakeld"-toestand, geen storing. Blijft altijd
    // gewoon de basisprijs, nooit indeterminate.
    log({ shadowSkipped: true, reason: "missing_config", basePrice, finalPrice: basePrice });
    return { price: basePrice };
  }

  // Zone-promotie (hotfix 2026-08-14, city-wide economische zones): een
  // ONOPGELOSTE, lange bestemming krijgt een kans om via de OFFICIËLE
  // PDOK-woonplaats alsnog aan Eindhoven/Roermond gekoppeld te worden.
  // Uitsluitend wanneer er nog geen bekende LocationRow is (die blijft altijd
  // leidend — geen dubbele lookup voor Eindhoven Airport/Designer Outlet
  // Roermond) EN de afstand de (nu bekende, echte) drempel al haalt.
  let effectiveDropoff: { id: string; city_id: string | null } | null = dropoff
    ? { id: dropoff.id, city_id: dropoff.city_id }
    : null;
  if (!effectiveDropoff && distanceKm > config.minDistanceKm && deps.lookupOfficialWoonplaats) {
    const zoneLookup = await resolveZoneCityIdForRawDropoff(
      dropoffRaw,
      deps.lookupOfficialWoonplaats,
      allowlist.byOfficialWoonplaats
    );
    if (zoneLookup.cityId) {
      effectiveDropoff = { id: `zone:${zoneLookup.cityId}`, city_id: zoneLookup.cityId };
    } else if (zoneLookup.liveLookupFailed && couldPlausiblyBeInZone(dropoffForPlausibility, dropoffRaw)) {
      // PDOK zelf onbereikbaar (niet: "succesvol geen match") vóór een
      // adres dat plausibel Eindhoven/Roermond zou kunnen zijn — onzeker,
      // nooit stilzwijgend de basisprijs.
      reportInfraFailure(deps, "deadhead_zone_lookup", "load_error");
      log({ shadowSkipped: true, reason: "zone_lookup_unavailable", basePrice, finalPrice: basePrice });
      return { indeterminate: true };
    }
  }

  const classification = classifyDestination({
    dropoff: effectiveDropoff,
    highDemandLocationIds: zones.locationIds,
    highDemandCityIds: zones.cityIds,
  });
  const result = computeShadowDeadhead({ distanceKm, durationMin, classification, config });

  const zoneEligible = Boolean(effectiveDropoff?.city_id && allowlist.cityIds.has(effectiveDropoff.city_id));
  const applied =
    result.eligibleForActivation &&
    zoneEligible &&
    typeof result.shadowPrice === "number" &&
    Number.isFinite(result.shadowPrice) &&
    result.shadowPrice > 0;
  const finalPrice = applied ? (result.shadowPrice as number) : basePrice;

  log({ ...result, applied, basePrice, finalPrice, zoneEligible });
  return { price: finalPrice };
}

/** Uitkomst van de PDOK-zonepromotiepoging — onderscheidt "geen match" van "lookup zelf mislukt". */
type ZoneLookupOutcome = { cityId: string | null; liveLookupFailed: boolean };

/**
 * Probeert eerst de live, officiële PDOK-woonplaats voor het ruwe
 * dropoff-adres (begrensd door PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS —
 * veiligheidsnet, productie-deps retryen al zelf); levert die geen match op
 * (PDOK zelf succesvol, gewoon een andere plaats), dan de smalle, individueel
 * geverifieerde postcode4-fallback. `liveLookupFailed` onderscheidt "de live
 * aanroep zelf is mislukt/timed out" van "PDOK antwoordde prima, gewoon geen
 * relevant document" — dat verschil bepaalt of de caller mag terugvallen op
 * de basisprijs of de offerte onzeker moet maken.
 */
async function resolveZoneCityIdForRawDropoff(
  dropoffRaw: string,
  lookupOfficialWoonplaats: (address: string) => Promise<string | null>,
  cityIdByWoonplaats: ReadonlyMap<string, string>
): Promise<ZoneLookupOutcome> {
  let woonplaats: string | null = null;
  let liveLookupFailed = false;
  try {
    woonplaats = await withTimeout(lookupOfficialWoonplaats(dropoffRaw), PDOK_ZONE_LOOKUP_OUTER_TIMEOUT_MS);
  } catch {
    liveLookupFailed = true;
  }
  if (woonplaats) {
    const zoneCityId = resolveZoneCityIdFromWoonplaats(woonplaats, cityIdByWoonplaats);
    if (zoneCityId) return { cityId: zoneCityId, liveLookupFailed: false };
  }
  const fallbackCityId = resolveZoneCityIdFromPostcode4Fallback(dropoffRaw, cityIdByWoonplaats);
  return { cityId: fallbackCityId, liveLookupFailed };
}

// ── Locatie-/klasse-resolutie ────────────────────────────────────────────────

/** Zoekt één actieve locatie op exacte slug. */
async function locationBySlug(
  supabase: PricingSupabaseClient,
  slug: string
): Promise<LocationRow | null> {
  const res = await supabase
    .from("locations")
    .select("id, slug, name, active, location_type, city_id")
    .eq("active", true)
    .eq("slug", slug)
    .limit(1)
    .maybeSingle();
  if (res.error) throw res.error;
  return res.data ?? null;
}

/**
 * Vindt een actieve locatie. Volgorde (Stap 10l):
 *
 *   1. EXACTE SLUG  — `slugify(raw)` tegen public.locations. Bestaat de locatie
 *      letterlijk, dan wint die ALTIJD. Een alias mag dit nooit overschrijven.
 *   2. WIJK/STAD    — alias-resolutie van een vrij (straat)adres via postcode of
 *      trefwoord; wijkregels vóór stadsfallback (zie location-aliases.ts).
 *   3. NAAM         — case-insensitieve naammatch, alleen als er geen alias was.
 *
 * Vóór 10l draaide stap 2 als eerste. Daardoor werd `rotterdam-kralingen`
 * teruggebracht naar `rotterdam` en rekende de quote de stadsprijs, terwijl de
 * tarievenpagina de wijkprijs toonde. Die volgorde is nu omgekeerd.
 */
async function findLocation(
  supabase: PricingSupabaseClient,
  raw: string
): Promise<LocationRow | null> {
  // 0. Smalle uitzondering die zelfs vóór de exacte-slug-stap wint (2026-08-19,
  //    hotfix): zie resolvePriorityLocationSlug() in location-aliases.ts.
  //    "Rotterdam centrum" slugify't toevallig naar de bestaande wijk-slug
  //    "rotterdam-centrum" (die geen eigen vaste route heeft) — dus zonder
  //    deze stap zou stap 1 hieronder die wijk altijd vinden vóórdat de
  //    alias-resolutie (stap 2) ooit aan bod komt. Uitsluitend voor dit ene,
  //    letterlijke kale label; alle andere exacte-slug-matches (ook de slug
  //    "rotterdam-centrum" zelf) behouden hun normale, absolute voorrang.
  const priorityAlias = resolvePriorityLocationSlug(raw);
  if (priorityAlias) {
    const prioritized = await locationBySlug(supabase, priorityAlias);
    if (prioritized) return prioritized;
  }

  // 1. exacte slug — heeft altijd voorrang op alias-resolutie
  const exactSlug = slugify(raw);
  if (exactSlug) {
    const exact = await locationBySlug(supabase, exactSlug);
    if (exact) return exact;
  }

  // 2. alias-resolutie: wijk eerst, stad als fallback
  const alias = resolveLocationSlug(raw);
  if (alias) {
    return await locationBySlug(supabase, alias);
  }

  // 3. naam case-insensitive — alleen zinvol zonder alias
  const byName = await supabase
    .from("locations")
    .select("id, slug, name, active, location_type, city_id")
    .eq("active", true)
    .ilike("name", raw)
    .limit(1)
    .maybeSingle();
  if (byName.error) throw byName.error;
  return byName.data ?? null;
}

/**
 * Actieve city-level locatie binnen deze `city_id` (2026-10-15). Uitsluitend
 * voor de wijk → stad-terugval bij vaste routes. Levert `null` als er geen
 * actieve city-locatie is (zoals bij Schiphol) of bij meer dan één — dan is er
 * geen eenduidige stad en vindt er geen terugval plaats.
 */
async function findCityLocation(
  supabase: PricingSupabaseClient,
  cityId: string
): Promise<LocationRow | null> {
  const res = await supabase
    .from("locations")
    .select("id, slug, name, active, location_type, city_id")
    .eq("active", true)
    .eq("city_id", cityId)
    .eq("location_type", "city")
    .limit(2);
  if (res.error) throw res.error;
  const rows = res.data ?? [];
  return rows.length === 1 ? rows[0]! : null;
}

async function findVehicleClass(
  supabase: PricingSupabaseClient,
  code: string
): Promise<VehicleClassRow | null> {
  const res = await supabase
    .from("vehicle_classes")
    .select("id, code, max_passengers, max_luggage, active")
    .eq("active", true)
    .eq("code", code)
    .limit(1)
    .maybeSingle();
  if (res.error) throw res.error;
  return res.data ?? null;
}

/** Meest recente actieve vaste routeprijs voor pickup→dropoff in deze klasse. */
async function findFixedRoute(
  supabase: PricingSupabaseClient,
  pickupId: string,
  dropoffId: string,
  vehicleClassId: string
): Promise<FixedRouteRow | null> {
  const res = await supabase
    .from("fixed_route_prices")
    .select(
      "price, return_price, currency, distance_km, estimated_duration_min, vat_rate, source_label, valid_from, active"
    )
    .eq("active", true)
    .eq("pickup_location_id", pickupId)
    .eq("dropoff_location_id", dropoffId)
    .eq("vehicle_class_id", vehicleClassId)
    .order("valid_from", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (res.error) throw res.error;
  return res.data ?? null;
}

// ── Deadhead-shadow config (SHADOW-ONLY) ─────────────────────────────────────

/**
 * Enige actieve deadhead-config. `null` bij nul rijen — of, verdediging-in-
 * diepte, bij onverhoopt meer dan één rij (mag niet gebeuren dankzij de
 * database-side partial unique index, maar deze leescode gaat er niet blind
 * van uit). Bij `null` slaat de caller de shadow-berekening over.
 */
export async function loadDeadheadConfig(supabase: PricingSupabaseClient): Promise<DeadheadConfig | null> {
  const res = await supabase
    .from("pricing_deadhead_config")
    .select("min_distance_km, deadhead_factor, max_deadhead_km")
    .eq("active", true)
    .limit(2);
  if (res.error) throw res.error;
  const rows = res.data ?? [];
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  return {
    minDistanceKm: row.min_distance_km,
    deadheadFactor: row.deadhead_factor,
    maxDeadheadKm: row.max_deadhead_km,
  };
}

/** Geconfigureerde high-demand-bestemmingen (nooit "perifeer"), als id-sets. */
export async function loadHighDemandZones(supabase: PricingSupabaseClient): Promise<HighDemandZoneIds> {
  const res = await supabase.from("pricing_high_demand_zones").select("city_id, location_id").eq("active", true);
  if (res.error) throw res.error;
  const cityIds = new Set<string>();
  const locationIds = new Set<string>();
  for (const row of res.data ?? []) {
    if (row.city_id) cityIds.add(row.city_id);
    if (row.location_id) locationIds.add(row.location_id);
  }
  return { cityIds, locationIds };
}

/** Beide zichten op dezelfde actieve deadhead-eligible-zone-rijen — één query. */
export type DeadheadZoneAllowlist = {
  /** Stadsniveau-allowlist (city_id) — beslist `zoneEligible` voor elke bekende dropoff. */
  cityIds: ReadonlySet<string>;
  /** Officiële-woonplaats → city_id — koppelt een ONOPGELOSTE bestemming via PDOK. */
  byOfficialWoonplaats: ReadonlyMap<string, string>;
};

/**
 * Expliciete, server-side allowlist van steden waarvoor deadhead-activering
 * is toegestaan (hotfix 2026-08-13/14, migratie 20260813090000, city-wide
 * zoneclassificatie). Eén query levert beide zichten: `cityIds` (bindt op
 * stadsniveau — zowel Eindhoven Airport als Designer Outlet Roermond resolven
 * via hun `city_id`) én `byOfficialWoonplaats` (de `label`-kolom is bij seed
 * exact `cities.name`, dus de officiële plaatsnaam — geen aparte tabel nodig).
 * Voorheen twee losse queries op dezelfde tabel (2026-08-14 samengevoegd:
 * minder round-trips, kleiner cold-start-risico).
 */
export async function loadDeadheadZoneAllowlist(
  supabase: PricingSupabaseClient
): Promise<DeadheadZoneAllowlist> {
  const res = await supabase
    .from("pricing_deadhead_eligible_zones")
    .select("city_id, label")
    .eq("active", true);
  if (res.error) throw res.error;
  const cityIds = new Set<string>();
  const byOfficialWoonplaats = new Map<string, string>();
  for (const row of res.data ?? []) {
    if (!row.city_id) continue;
    cityIds.add(row.city_id);
    byOfficialWoonplaats.set(normalizeOfficialWoonplaats(row.label), row.city_id);
  }
  return { cityIds, byOfficialWoonplaats };
}

// ── Aankomsttoeslag per luchthaven (2026-10-10) ──────────────────────────────

/**
 * Actieve aankomsttoeslag voor deze ophaallocatie. `null` wanneer er geen
 * actieve rij is (dan geldt er geen toeslag — nooit een stilzwijgende default)
 * of wanneer er onverhoopt meer dan één actieve rij staat. Dat laatste kan niet
 * door de partial unique index, maar deze leescode gaat daar niet blind van uit.
 */
export async function loadArrivalSurcharges(
  supabase: PricingSupabaseClient
): Promise<Map<string, AirportArrivalSurchargeConfig>> {
  const res = await supabase
    .from("pricing_airport_arrival_surcharge")
    .select("airport_location_id, surcharge_cents, airport:locations!inner ( slug )")
    .eq("active", true);
  if (res.error) throw res.error;

  const out = new Map<string, AirportArrivalSurchargeConfig>();
  for (const raw of res.data ?? []) {
    const row = raw as unknown as {
      airport_location_id: string;
      surcharge_cents: number;
      airport: { slug: string } | null;
    };
    if (!row.airport?.slug) continue;
    // Defensief: twee actieve rijen voor dezelfde luchthaven kan niet door de
    // partial unique index. Mocht het tóch gebeuren, dan geen willekeurige
    // winnaar kiezen maar de luchthaven overslaan (fail-closed op de toeslag).
    if (out.has(row.airport_location_id)) {
      out.delete(row.airport_location_id);
      continue;
    }
    out.set(row.airport_location_id, {
      airportSlug: row.airport.slug,
      surchargeCents: row.surcharge_cents,
    });
  }
  return out;
}

// ── Pickup-aanrijmodel config (2026-08-18) ───────────────────────────────────

/** Enige actieve aanrijmodel-configuratie. `null` bij nul (of onverhoopt >1) actieve rijen. */
export async function loadApproachFeeConfig(supabase: PricingSupabaseClient): Promise<ApproachFeeConfig | null> {
  const res = await supabase
    .from("pricing_approach_fee_config")
    .select(
      "customer_share_pct, free_km, full_coverage_km, max_customer_component_cents, max_approach_km, per_km_cents, per_min_cents"
    )
    .eq("active", true)
    .limit(2);
  if (res.error) throw res.error;
  const rows = res.data ?? [];
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  return {
    customerSharePct: row.customer_share_pct,
    freeKm: row.free_km,
    fullCoverageKm: row.full_coverage_km,
    maxCustomerComponentCents: row.max_customer_component_cents,
    maxApproachKm: row.max_approach_km,
    perKmCents: row.per_km_cents,
    perMinCents: row.per_min_cents,
  };
}

/** Actieve operationele standplaatsen, per slug. */
export async function loadOperationalBases(
  supabase: PricingSupabaseClient
): Promise<ReadonlyMap<string, OperationalBase>> {
  const res = await supabase
    .from("pricing_operational_bases")
    .select("id, slug, label, postcode, latitude, longitude")
    .eq("active", true);
  if (res.error) throw res.error;
  const map = new Map<string, OperationalBase>();
  for (const row of res.data ?? []) {
    map.set(row.slug, {
      id: row.id,
      slug: row.slug,
      label: row.label,
      postcode: row.postcode,
      latitude: row.latitude,
      longitude: row.longitude,
    });
  }
  return map;
}

/**
 * Officiële-gemeentenaam (genormaliseerd) → standplaats-slug, voor alle
 * actieve servicegebieden van een actieve standplaats. Twee losse queries +
 * JS-join (i.p.v. een PostgREST-embed) — eenvoudiger te verifiëren en geen
 * afhankelijkheid van `!inner`-filtergedrag op de geëmbedde relatie.
 */
export async function loadServiceAreaBaseSlugs(
  supabase: PricingSupabaseClient
): Promise<ReadonlyMap<string, string>> {
  const [basesRes, areasRes] = await Promise.all([
    supabase.from("pricing_operational_bases").select("id, slug").eq("active", true),
    supabase.from("pricing_service_areas").select("base_id, gemeente_naam").eq("active", true),
  ]);
  if (basesRes.error) throw basesRes.error;
  if (areasRes.error) throw areasRes.error;
  const slugById = new Map<string, string>();
  for (const row of basesRes.data ?? []) slugById.set(row.id, row.slug);
  const map = new Map<string, string>();
  for (const row of areasRes.data ?? []) {
    const slug = slugById.get(row.base_id);
    if (slug) map.set(normalizeGemeenteNaam(row.gemeente_naam), slug);
  }
  return map;
}

// ── Regel-gebaseerde fallback (INTERN — v1 niet klantzichtbaar) ──────────────

// ── Analytics-/auditlog ──────────────────────────────────────────────────────

/**
 * Schrijft de offerte weg naar pricing_quote_logs (service_role). Nooit
 * blokkerend. `shadow` is SHADOW-ONLY observatiedata (deadhead-model,
 * `null` als deze offerte niet via het afstand-tarief liep) en komt
 * uitsluitend in `price_breakdown` terecht — beïnvloedt niets anders.
 */
/**
 * Geëxporteerd met een INJECTEERBARE logclient (2026-10-17) zodat tests de
 * werkelijke insert-payload kunnen vangen in plaats van de broncode te scannen.
 * Productie geeft niets mee en krijgt `createPricingLogClient()`.
 */
export async function logQuote(
  input: PricingQuoteInput,
  result: PricingQuoteResult,
  shadow: ShadowLogEntry | null = null,
  pickupApproach: PickupApproachLogEntry | null = null,
  routingFailure: RoutingFailureLogEntry | null = null,
  injectedLogger?: PricingSupabaseClient | null
): Promise<void> {
  const logger = injectedLogger !== undefined ? injectedLogger : createPricingLogClient();
  if (!logger) return; // geen service-role key → stil overslaan

  // `pickupApproach` genest onder een eigen sleutel — de bestaande, al-live
  // shadow-structuur (top-level velden als `applied`/`reason`) blijft exact
  // ongewijzigd, zodat bestaande queries/tests op price_breakdown->>'...'
  // blijven werken. `null` wanneer er geen dynamische pickup-aanrijstap was
  // (bv. een vaste route).
  // economicFloor (2026-08-19, hotfix) — uitsluitend gevuld op een BESCHIKBARE
  // offerte, rechtstreeks van `result` gelezen (in tegenstelling tot shadow/
  // pickupApproach heeft dit geen apart record*-side-channel nodig: het komt
  // nooit voor bij een offer_on_request-uitkomst, dus `result.economicFloor`
  // is altijd de volledige, definitieve waarheid).
  const economicFloor = result.available ? result.economicFloor : null;
  // marginShadow (fase 1, 2026-12) — rendementsbewaking in shadow. Alleen in de
  // log, nooit in het antwoord aan de klant; uit zolang de server-only
  // configuratie ontbreekt. Zie lib/pricing/margin-shadow.ts.
  const marginShadow = marginShadowForLog(
    result.available
      ? {
          priceCents: result.priceCents,
          vatRate: result.vatRate,
          distanceKm: result.distanceKm,
          estimatedDurationMin: result.estimatedDurationMin,
          returnApplied: result.returnApplied,
        }
      : null
  );
  // `routingFailure` (2026-10-16) onder een eigen sleutel, net als
  // pickupApproach/economicFloor: bestaande queries op price_breakdown->>'...'
  // blijven ongemoeid. Dit is de DUURZAME vindplaats van fase, HTTP-status en
  // Google-status/code — `error_code` blijft compact en querybaar.
  // `infraFailure` (Monitoring 2.0, 2026-11-21): configuratie-/lookupstoring,
  // apart van `unknown_location`. Alleen als sleutel aanwezig wanneer gevuld,
  // zodat bestaande breakdown-vormen exact gelijk blijven. Zie infra-failure.ts.
  const infraFailure = result.available ? null : infraFailureFor(result);
  const breakdown: Json | null =
    shadow || pickupApproach || economicFloor || routingFailure || infraFailure || marginShadow
      ? ({
          ...(shadow as unknown as Record<string, Json>),
          pickupApproach: pickupApproach as unknown as Json,
          economicFloor: economicFloor as unknown as Json,
          routingFailure: routingFailure as unknown as Json,
          ...(infraFailure ? { infraFailure: infraFailure as unknown as Json } : {}),
          ...(marginShadow ? { marginShadow: marginShadow as unknown as Json } : {}),
        } as Json)
      : null;

  const row: TablesInsert<"pricing_quote_logs"> = {
    pickup_input: input.pickup ?? null,
    dropoff_input: input.dropoff ?? null,
    vehicle_class_code: input.vehicleClass ?? DEFAULT_VEHICLE_CLASS,
    passengers: input.passengers ?? null,
    luggage: input.luggage ?? null,
    is_return: input.returnTrip === true,
    quoted_price: result.available ? result.price : null,
    currency: "EUR",
    // BUGFIX: was hardcoded op "fixed_route_prices" ongeacht de echte bron,
    // waardoor distance_tariff-offertes verkeerd gelabeld werden. Nodig zodat
    // de shadow-logregels hieronder correct aan hun bron zijn toe te schrijven.
    // DB-CHECK kent alleen fixed_route_prices/pricing_rules/distance_tariff:
    // een duurproduct is een regelgebaseerde prijs → "pricing_rules" (de
    // details staan in price_breakdown.durationProduct).
    price_source: result.available ? (result.source === "duration_product" ? "pricing_rules" : result.source) : null,
    // NB: data_source blijft "supabase"/null — de DB-CHECK op deze kolom staat
    // uitsluitend ('supabase','fallback') toe, geen 'routing'. Dat is een
    // apart, hier niet meegenomen mankement (buiten scope van dit plan); een
    // wijziging naar result.dataSource zou elke distance_tariff-insert laten
    // falen op de CHECK-constraint, incl. de nieuwe shadow-logregel hieronder.
    data_source: result.available ? "supabase" : null,
    distance_km: result.available ? result.distanceKm : null,
    estimated_duration_min: result.available ? result.estimatedDurationMin : null,
    error_code: result.available ? null : result.reason,
    price_breakdown: breakdown,
    request_payload: {
      pickup: input.pickup,
      dropoff: input.dropoff,
      vehicleClass: input.vehicleClass ?? DEFAULT_VEHICLE_CLASS,
      passengers: input.passengers ?? null,
      luggage: input.luggage ?? null,
      returnTrip: input.returnTrip === true,
    } satisfies Json,
  };

  await logger.from("pricing_quote_logs").insert(row);
}
