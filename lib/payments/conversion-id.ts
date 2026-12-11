import { createHash } from "node:crypto";

/**
 * Conversie-ID voor GA4 `purchase` en de Google Ads-conversie (transaction_id).
 *
 * Eisen: uniek per betaalde boeking, stabiel (elke tab, elk apparaat en elke
 * herhaling geeft hetzelfde ID, zodat GA4 en Google Ads zelf ontdubbelen) en
 * niet-persoonlijk. Daarom geen booking_ref (raadbaar, staat in mails) en niet
 * het boekings-id zelf (dat is de capability van /api/payments/status), maar een
 * SHA-256 daarvan met een vaste domeinprefix. Het boekings-id is een
 * willekeurige UUID v4 (122 bits), dus terugrekenen of raden is niet haalbaar.
 *
 * Alleen server-side: het ID komt uitsluitend uit de status-respons van een
 * als betaald gemarkeerde boeking (webhook of Stripe-verificatie). Voor correcties
 * (terugbetaling, annulering) rekent `scripts/conversion-id.ts` hetzelfde ID
 * uit vanuit het boekings-id.
 */
export const CONVERSION_ID_PREFIX = "t4x-";

export function conversionIdFor(bookingId: string): string {
  const digest = createHash("sha256").update(`t4xi:conversion:v1:${bookingId.trim().toLowerCase()}`).digest("hex");
  return `${CONVERSION_ID_PREFIX}${digest.slice(0, 32)}`;
}
