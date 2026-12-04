import { useTranslations } from "next-intl";
import { durationOptions, isHourlyService, type BookingProduct } from "@/lib/booking/duration";

/**
 * Duurkeuze in stap 1 (Route) voor dagtochten en uurproducten. Toont geen
 * prijs: die komt uitsluitend van /api/pricing/quote, die ook de minimale
 * duur, alle ritdelen en de extra-uurprijs bepaalt.
 */
export default function DurationFields({
  product,
  onProduct,
}: {
  product: BookingProduct;
  onProduct: (p: BookingProduct) => void;
}) {
  const t = useTranslations("booking");
  // Elk product: chauffeur blijft, of brengen en ophalen. Bij een uurproduct
  // betekent "chauffeur blijft" de uurdienst vanaf en tot het ophaaladres.
  const service = isHourlyService(product);
  const currentMode = product.mode ?? "driver_stays";
  const hoursLabel = service ? t("duurDienst") : t("duurVerblijf");
  return (
    <fieldset className="mb-5 rounded-xl border border-line bg-fog p-4" data-duration-product={product.type}>
      <legend className="px-1 text-sm font-semibold text-ink">{t(`duurProduct.${product.type}`)}</legend>
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label={t("duurVorm")}>
        {(["driver_stays", "drop_and_pick"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={currentMode === mode}
            onClick={() => onProduct({ ...product, mode })}
            className={`min-h-11 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors ${
              currentMode === mode ? "border-accent bg-accent text-white" : "border-line bg-white text-[#4E565E] hover:text-ink"
            }`}
          >
            {t(`duurVormOptie.${mode}`)}
          </button>
        ))}
      </div>
      <label className="block text-sm font-medium text-ink" htmlFor="f-duur">
        {hoursLabel}
      </label>
      <select
        id="f-duur"
        name="duur"
        value={String(product.hours)}
        onChange={(e) => onProduct({ ...product, hours: Number(e.target.value) })}
        className="mt-1.5 min-h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink"
      >
        {durationOptions().map((h) => (
          <option key={h} value={String(h)}>
            {t("duurUren", { uren: String(h).replace(".", ",") })}
          </option>
        ))}
      </select>
      <p className="mt-2 text-xs leading-relaxed text-secondary">
        {service ? t("duurUitlegUur") : t(`duurUitlegDagtocht.${currentMode}`)}
      </p>
    </fieldset>
  );
}
