/**
 * Keuzelijsten voor datum en tijd in de hero-zin op desktop (≥ 768px).
 *
 * Waarom (02-12-2026): de native <input type="date"/"time"> toont op desktop
 * "dd-mm-jjjj" en "--:--" en vraagt klikken in losse segmenten en typen. Klanten
 * liepen daar vast vóór ze een prijs zagen. Een keuzelijst werkt met één klik,
 * net als passagiers en bagage. Waarden blijven exact hetzelfde formaat
 * (YYYY-MM-DD en HH:MM), dus de prijsaanvraag verandert niet. Mobiel gebruikt
 * nog steeds de sheet met native pickers (die werken daar goed).
 */

/** Aantal kiesbare dagen vanaf vandaag. */
export const HERO_DATE_DAYS = 120;
/** Tijdstappen in minuten. */
export const HERO_TIME_STEP_MIN = 15;

/** ISO-datums vanaf `todayIso` (inclusief), `days` stuks, als kalenderdagen (UTC-rekenkunde). */
export function heroDateOptions(todayIso: string, days: number = HERO_DATE_DAYS): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayIso)) return [];
  const [y, m, d] = todayIso.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d);
  return Array.from({ length: days }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10));
}

/** Tijden "00:00" … "23:45" in stappen van `stepMin`. */
export function heroTimeOptions(stepMin: number = HERO_TIME_STEP_MIN): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += stepMin) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return out;
}

/**
 * Een eerder gekozen of via deep-link meegegeven waarde die niet in de lijst
 * staat (bv. 14:20) blijft kiesbaar: anders zou de keuzelijst stil een andere
 * waarde tonen dan de prijsaanvraag gebruikt.
 */
export function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [...options, current].sort() : options;
}

/**
 * Voor vandaag alleen tijden die nog niet voorbij zijn (05-12-2026): een
 * verstreken tijd geeft geen prijs en wordt door /api/bookings geweigerd, dus
 * hoort hij niet kiesbaar te zijn. `isFuture` is dezelfde toets als de zin
 * gebruikt (isFutureAmsterdamDeparture). Andere dagen: ongewijzigd.
 */
export function upcomingTimes(
  date: string,
  todayIso: string,
  times: string[],
  isFuture: (date: string, time: string) => boolean
): string[] {
  return date && date === todayIso ? times.filter((t) => isFuture(date, t)) : times;
}
