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

/* ── Eigen kiezers in de huisstijl (05-12-2026) ───────────────────────────
 * Kalender en uur/kwartier-raster vervangen de systeemkeuzelijsten op desktop.
 * Alles als kalenderdagen in UTC-rekenkunde: de tijdzone verschuift geen dag.
 */

/** `iso` + `days` kalenderdagen. */
export function isoAddDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "YYYY-MM" van een ISO-datum. */
export const monthOf = (iso: string) => iso.slice(0, 7);

/** Maand `ym` ("YYYY-MM") + `delta` maanden, als "YYYY-MM". */
export function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/**
 * Kalenderraster van maand `ym`, maandag eerst: `null` vult de weken aan het
 * begin en eind aan, zodat de lengte een veelvoud van 7 is.
 */
export function monthGrid(ym: string): (string | null)[] {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // ma=0 … zo=6
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** Kiesbaar: vanaf vandaag t/m vandaag + HERO_DATE_DAYS − 1 (zelfde bereik als voorheen). */
export function dateSelectable(iso: string, todayIso: string, days: number = HERO_DATE_DAYS): boolean {
  return iso >= todayIso && iso <= isoAddDays(todayIso, days - 1);
}

/** De vier kwartieren van uur `hour` (0–23) als "HH:MM". */
export function quartersOf(hour: number, stepMin: number = HERO_TIME_STEP_MIN): string[] {
  const hh = String(hour).padStart(2, "0");
  return Array.from({ length: 60 / stepMin }, (_, i) => `${hh}:${String(i * stepMin).padStart(2, "0")}`);
}

/** Een uur is kiesbaar zolang minstens één kwartier ervan kiesbaar is. */
export function hourSelectable(hour: number, selectable: (time: string) => boolean): boolean {
  return quartersOf(hour).some(selectable);
}
