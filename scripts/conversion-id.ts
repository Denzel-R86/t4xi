/**
 * Rekent het conversie-ID (transaction_id) uit voor een boekings-id, voor het
 * handmatig corrigeren van een conversie in Google Ads na een terugbetaling of
 * annulering. Leest niets en schrijft niets.
 *
 *   npx tsx scripts/conversion-id.ts <boekings-id>
 */
import { conversionIdFor } from "@/lib/payments/conversion-id";
import { parseBookingIdParam } from "@/lib/payments/status";

const id = parseBookingIdParam(process.argv[2] ?? null);
if (!id) {
  console.error("Gebruik: npx tsx scripts/conversion-id.ts <boekings-id (UUID)>");
  process.exit(1);
}
console.log(conversionIdFor(id));
