/**
 * Tijd van de dag voor de immersive hero (20-12-2026). Puur presentatie: deze
 * waarde gaat nooit naar prijs, quote of handoff (het nachttarief rekent de
 * server zelf, los hiervan).
 *
 * Zonder gekozen tijd: blauw uur (standaardbeeld). Met datum + tijd: op basis
 * van zonsopkomst en -ondergang voor Amsterdam (NOAA-benadering, geen externe
 * API). Lukt de berekening niet (poolnacht e.d.), dan de vaste vensters uit de
 * brief: 05–08 dageraad, 08–17 dag, 17–20 gouden uur, 20–05 nacht.
 */
export type TimeOfDay = "blue-hour" | "dawn" | "day" | "golden" | "night";

const AMS = { lat: 52.3676, lon: 4.9041 };
const RAD = Math.PI / 180;

/** Minuten na middernacht UTC van zonsopkomst/-ondergang (zenit 90,833°), of null. */
export function sunTimesUtc(isoDate: string, lat = AMS.lat, lon = AMS.lon): { rise: number; set: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const y = Number(m[1]);
  const start = Date.UTC(y, 0, 0);
  const day = Math.round((Date.UTC(y, Number(m[2]) - 1, Number(m[3])) - start) / 86400000);
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const eqTime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const cosHa = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) - Math.tan(lat * RAD) * Math.tan(decl);
  if (cosHa < -1 || cosHa > 1) return null;
  const ha = Math.acos(cosHa) / RAD;
  return { rise: 720 - 4 * (lon + ha) - eqTime, set: 720 - 4 * (lon - ha) - eqTime };
}

/** Verschil Europe/Amsterdam ↔ UTC in minuten op die datum (60 of 120). */
function amsterdamOffsetMinutes(isoDate: string): number {
  const noonUtc = new Date(`${isoDate}T12:00:00Z`);
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Amsterdam",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(noonUtc);
  return (Number(local) - 12) * 60;
}

function fixedWindow(minutes: number): TimeOfDay {
  const h = minutes / 60;
  if (h >= 5 && h < 8) return "dawn";
  if (h >= 8 && h < 17) return "day";
  if (h >= 17 && h < 20) return "golden";
  return "night";
}

/** Tijd van de dag voor een vertrek (YYYY-MM-DD + HH:MM, Amsterdamse tijd). */
export function timeOfDayFor(date: string, time: string): TimeOfDay {
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!date || !tm) return "blue-hour";
  const minutes = Number(tm[1]) * 60 + Number(tm[2]);
  const sun = sunTimesUtc(date);
  if (!sun) return fixedWindow(minutes);
  const off = amsterdamOffsetMinutes(date);
  const rise = sun.rise + off;
  const set = sun.set + off;
  if (minutes >= rise - 50 && minutes < rise + 60) return "dawn";
  if (minutes >= set - 75 && minutes < set + 25) return "golden";
  if (minutes >= rise + 60 && minutes < set - 75) return "day";
  return "night";
}
