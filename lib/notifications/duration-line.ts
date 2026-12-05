// Eén regel voor een duurproduct in de boekingsmails (klant en operations,
// HTML en platte tekst). Gegevens komen uit de geaccepteerde prijs-snapshot;
// hier wordt niets berekend behalve opmaak.

export type BookingDurationInfo = {
  type: "day_trip" | "hourly" | "wedding" | "event";
  /** null = uurdienst (chauffeur blijft, eindigt op het ophaaladres). */
  mode: "drop_and_pick" | "driver_stays" | null;
  /** Geleverde dienst- of verblijfsduur in uren. */
  hours: number;
  extraHourPriceCents: number;
  /** Tweede bestemming van een dagtocht; ontbreekt of null: geen. */
  via?: string | null;
};

const COPY = {
  nl: {
    label: "Dienst",
    type: { day_trip: "Dagtocht", hourly: "Chauffeur per uur", wedding: "Bruiloft", event: "Event" },
    mode: { driver_stays: "chauffeur blijft beschikbaar", drop_and_pick: "brengen en ophalen" },
    via: (v: string) => `ook naar ${v}`,
    stay: (h: string) => `${h} uur verblijf`,
    service: (h: string) => `${h} uur chauffeursdienst`,
    extra: (e: string) => `extra uur ${e} (vooraf te boeken)`,
    intl: "nl-NL",
  },
  en: {
    label: "Service",
    type: { day_trip: "Day trip", hourly: "Chauffeur by the hour", wedding: "Wedding", event: "Event" },
    mode: { driver_stays: "driver stays available", drop_and_pick: "drop off and pick up" },
    via: (v: string) => `also to ${v}`,
    stay: (h: string) => `${h} hours at the destination`,
    service: (h: string) => `${h} chauffeur hours`,
    extra: (e: string) => `extra hour ${e} (booked in advance)`,
    intl: "en-GB",
  },
} as const;

export function durationLabel(locale: "nl" | "en"): string {
  return COPY[locale].label;
}

/** Bijv. "Dagtocht · chauffeur blijft beschikbaar · 3 uur verblijf · extra uur € 59". */
export function durationLine(info: BookingDurationInfo, locale: "nl" | "en"): string {
  const c = COPY[locale];
  const hours = locale === "nl" ? String(info.hours).replace(".", ",") : String(info.hours);
  const extra = new Intl.NumberFormat(c.intl, { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(
    info.extraHourPriceCents / 100
  );
  return [
    c.type[info.type],
    info.mode ? c.mode[info.mode] : null,
    info.via ? c.via(info.via) : null,
    info.mode ? c.stay(hours) : c.service(hours),
    c.extra(extra),
  ]
    .filter(Boolean)
    .join(" · ");
}
