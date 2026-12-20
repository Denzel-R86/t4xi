"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Odometer } from "@/components/horizon/motion";
import type { SentenceBooking } from "@/components/booking-sentence/useSentenceBooking";

/*
 * Uitkomst + hoofdactie (Immersive Hero 3.0): "[Bekijk mijn vaste prijs →]".
 * Zelfde staten en dezelfde klik-afhandeling als de klassieke zin
 * (useSentenceBooking.onConfirmClick: handoff via sessionStorage, nooit een
 * adres in de URL). De prijs verschijnt pas na de reis van de routelijn.
 */
export function HeroPriceButton({ b }: { b: SentenceBooking }) {
  const t = useTranslations("zin");
  const th = useTranslations("hero3");
  const priced = b.quote.status === "ready" && b.showPrice && b.quoteReady;
  const blocked = b.addressesSet && !b.quoteReady;

  let status: React.ReactNode;
  if (b.addressesSet && !b.quoteReady) status = t("kiesDatumTijdBagage");
  else if (b.busy) status = t("berekenen");
  else if (b.quote.status === "onrequest") status = `${t("opAanvraag")} · ${t("opAanvraagNa")}`;
  else if (b.quote.status === "error")
    status = b.quote.reason === "rate_limited" ? `${t("rateLimited")} · ${t("rateLimitedNa")}` : `${t("fout")} · ${t("foutNa")}`;
  else status = `${t("leeg")} · ${t("leegNa")}`;

  return (
    <div ref={b.resultRef} className="ih-result ih-enter ih-enter--cta" aria-live="polite" aria-busy={b.busy}>
      {priced && b.quote.status === "ready" ? (
        <div className="ih-price" data-hero-price>
          <span className="ih-price-label">{t("vastePrijs")}</span>
          <b className="ih-price-value">
            €&nbsp;
            <Odometer value={b.quote.price} />
          </b>
          <span className="ih-price-note">{t("inclBtwVast")}</span>
        </div>
      ) : null}
      <div className="ih-cta-row">
        <Link
          href={b.href}
          className={`ih-cta ${blocked ? "is-blocked" : ""}`}
          onClick={b.onConfirmClick}
          aria-disabled={blocked || undefined}
        >
          <span>{priced ? t("boekDezeRit") : th("cta")}</span>
          <svg className="ih-cta-arrow" viewBox="0 0 20 12" aria-hidden="true" focusable="false">
            <path d="M1 6h17M13 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        {!priced && <p className="ih-status">{status}</p>}
      </div>
    </div>
  );
}
