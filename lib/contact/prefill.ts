export const PRIVATE_CONTACT_TOPICS = [
  "privateRide",
  "privateAirport",
  "privateEvent",
  "privateOther",
] as const;

export const BUSINESS_CONTACT_TOPICS = [
  "businessTransport",
  "businessAgreement",
  "businessEvent",
  "businessOther",
] as const;

export type ContactAudience = "private" | "business";
export type PrivateContactTopic = (typeof PRIVATE_CONTACT_TOPICS)[number];
export type BusinessContactTopic = (typeof BUSINESS_CONTACT_TOPICS)[number];
export type ContactTopic = PrivateContactTopic | BusinessContactTopic | "";

type SearchValue = string | string[] | undefined;

function first(value: SearchValue): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

/**
 * Laat alleen bekende formulierkeuzes vanuit de URL door. Zo kan een campagne-
 * of landingspagina het formulier gericht openen zonder willekeurige querytekst
 * in de UI of de uiteindelijke leadmail te laten belanden.
 */
export function contactPrefill(searchParams: {
  audience?: SearchValue;
  topic?: SearchValue;
}): { audience: ContactAudience; topic: ContactTopic } {
  const audience: ContactAudience = first(searchParams.audience) === "business"
    ? "business"
    : "private";
  const requestedTopic = first(searchParams.topic);
  const allowedTopics: readonly string[] = audience === "business"
    ? BUSINESS_CONTACT_TOPICS
    : PRIVATE_CONTACT_TOPICS;

  return {
    audience,
    topic: allowedTopics.includes(requestedTopic) ? requestedTopic as ContactTopic : "",
  };
}

/**
 * Kwalificatievragen, contextafhankelijk. Een luchthaventransfer vraagt alleen
 * reizigers en datum; dagtochten, chauffeur per uur, groepen, meerdaagse ritten
 * en bruiloften vragen ook dagen, uren per dag en een indicatief budget. Zo kan
 * een aanvraag bij het eerste contact worden beoordeeld zonder heen-en-weer.
 */
export const TRIP_DETAIL_TOPICS: readonly ContactTopic[] = [
  "privateRide",
  "privateAirport",
  "privateEvent",
  "businessTransport",
  "businessEvent",
];

export const SERVICE_TYPE_TOPICS: readonly ContactTopic[] = [
  "privateRide",
  "privateEvent",
  "businessEvent",
];

export const SERVICE_TYPES = [
  "transfer",
  "dayTrip",
  "hourly",
  "group",
  "multiDay",
  "wedding",
  "other",
] as const;

export type ServiceType = (typeof SERVICE_TYPES)[number];

/** Diensttypen waarvoor duur, aantal dagen en budget de prijs bepalen. */
export const EXTENDED_SERVICE_TYPES: readonly ServiceType[] = [
  "dayTrip",
  "hourly",
  "group",
  "multiDay",
  "wedding",
];

export function showsTripDetails(topic: string): boolean {
  return (TRIP_DETAIL_TOPICS as readonly string[]).includes(topic);
}

export function showsServiceType(topic: string): boolean {
  return (SERVICE_TYPE_TOPICS as readonly string[]).includes(topic);
}

export function showsExtendedDetails(topic: string, serviceType: string): boolean {
  return showsServiceType(topic) && (EXTENDED_SERVICE_TYPES as readonly string[]).includes(serviceType);
}

/** Grenzen die client en server delen. */
export const QUALIFICATION_LIMITS = {
  passengers: { min: 1, max: 50 },
  days: { min: 1, max: 14 },
  hoursPerDay: { min: 1, max: 16 },
  budget: { min: 1, max: 100_000 },
  period: { max: 80 },
} as const;
