"use client";

import type { MouseEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import Icon from "@/components/ui/Icon";
import { InlineDetails } from "@/components/booking-sentence/InlineDetails";
import { DetailsSheet, DETAILS_SHEET_ID, HERO_LUGGAGE } from "@/components/booking-sentence/DetailsSheet";
import type { SentenceBooking } from "@/components/booking-sentence/useSentenceBooking";

/*
 * Ritdetails (Immersive Hero 3.0): "Kies datum ⌄  Kies tijd ⌄  1 passagier ⌄  Bagage ⌄".
 *
 * Desktop: dezelfde eigen kiesvensters als de klassieke zin (InlineDetails,
 * PR #125: toetsenbord, focusherstel, geen paginasprong), alleen als rij.
 * Mobiel: twee rijen (datum + tijd, passagiers + bagage) die de bestaande
 * detail-sheet openen; de focus keert terug naar de knop waarmee je opende.
 */
export function HeroTripDetails({ b }: { b: SentenceBooking }) {
  const t = useTranslations("zin");
  const th = useTranslations("hero3");
  const format = useFormatter();
  const { details: d, detailsTriggerRef, setDetailsOpen } = b;
  const luggageKey = HERO_LUGGAGE.find((l) => l.value === d.luggage)?.labelKey;
  const dateText = d.date
    ? format.dateTime(new Date(`${d.date}T00:00:00Z`), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    : t("kiesDatum");

  function open(e: MouseEvent<HTMLButtonElement>) {
    // Eén sheet voor alle vier: de focus gaat straks terug naar déze knop.
    detailsTriggerRef.current = e.currentTarget;
    setDetailsOpen(true);
  }

  // Zelfde hoofdletter als de desktoprij (InlineDetails layout="row").
  const cap = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
  const chip = (name: string, label: string, raw: string, filled: boolean) => {
    const text = cap(raw);
    return (
    <button
      type="button"
      data-detail={name}
      className={`ih-chip ${filled ? "is-filled" : ""}`}
      aria-haspopup="dialog"
      aria-expanded={b.detailsOpen}
      aria-controls={DETAILS_SHEET_ID}
      aria-label={`${label}: ${text}`}
      onClick={open}
    >
      <span className="ih-chip-text">{text}</span>
      <Icon name="chevron-down" size={14} className="ih-chip-chevron" />
    </button>
    );
  };

  return (
    <div className="ih-details-wrap ih-enter ih-enter--details" role="group" aria-label={th("details")}>
      <div className="ih-desktop-only">
        <InlineDetails layout="row" details={d} onChange={(patch) => b.commitDetails({ ...d, ...patch })} />
      </div>
      <div className="ih-mobile-only ih-chips">
        {chip("date", t("ariaDatum"), dateText, Boolean(d.date))}
        {chip("time", t("ariaTijd"), d.time || t("kiesTijd"), Boolean(d.time))}
        {chip("passengers", t("ariaPassagiers"), t("passagiersAantal", { count: d.passengers }), true)}
        {chip("luggage", t("ariaBagage"), luggageKey ? t(luggageKey) : t("kiesBagage"), Boolean(luggageKey))}
      </div>
      <DetailsSheet
        open={b.detailsOpen}
        details={d}
        onCommit={b.commitDetails}
        onClosed={() => b.setDetailsOpen(false)}
        returnFocusRef={detailsTriggerRef}
      />
    </div>
  );
}
