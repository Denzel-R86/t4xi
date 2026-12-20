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
  const { quote, showPrice, quoteReady, addressesSet, busy, resultRef, href, onConfirmClick } = b;
  const priced = quote.status === "ready" && showPrice && quoteReady;
  const blocked = addressesSet && !quoteReady;

  let status: React.ReactNode;
  if (addressesSet && !quoteReady) status = t("kiesDatumTijdBagage");
  else if (busy) status = t("berekenen");
  else if (quote.status === "onrequest") status = `${t("opAanvraag")} · ${t("opAanvraagNa")}`;
  else if (quote.status === "error")
    status = quote.reason === "rate_limited" ? `${t("rateLimited")} · ${t("rateLimitedNa")}` : `${t("fout")} · ${t("foutNa")}`;
  else status = `${t("leeg")} · ${t("leegNa")}`;

  return (
    <div ref={resultRef} className="ih-result ih-enter ih-enter--cta" aria-live="polite" aria-busy={busy}>
      {priced && quote.status === "ready" ? (
        <div className="ih-price" data-hero-price>
          <span className="ih-price-label">{t("vastePrijs")}</span>
          <b className="ih-price-value">
            €&nbsp;
            <Odometer value={quote.price} />
          </b>
          <span className="ih-price-note">{t("inclBtwVast")}</span>
        </div>
      ) : null}
      <div className="ih-cta-row">
        <Link
          href={href}
          className={`ih-cta ${blocked ? "is-blocked" : ""}`}
          onClick={onConfirmClick}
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
