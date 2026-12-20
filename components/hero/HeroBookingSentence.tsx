"use client";

import { useTranslations } from "next-intl";
import { AddressSheet, SuggestionText } from "@/components/booking-sentence/AddressSheet";
import type { SentenceBooking } from "@/components/booking-sentence/useSentenceBooking";

/*
 * Laag 07 — de boekingszin zelf (Immersive Hero 3.0):
 *
 *   Ik reis van
 *   Almere Poort ↘
 *   naar Schiphol ↘
 *
 * Vaste regelopbouw (geen ongecontroleerde afbreking). De plaatsen zijn
 * champagne met een subtiele onderstreping: dat is het teken dat je ze kunt
 * wijzigen. Desktop (≥ 768px): echte invoervelden (combobox) met de gedeelde
 * suggesties, exact als de klassieke zin. Mobiel: knoppen die de bestaande
 * adres-sheet openen. Status en logica komen uit useSentenceBooking.
 *
 * Lange namen: het veld is zo breed als zijn tekst, nooit breder dan de regel;
 * daarna kapt de weergave af met een ellips. De zin toont de korte naam
 * (sentenceDisplayLabel); het volledige adres blijft de waarde voor prijs en
 * handoff.
 */

function EditArrow() {
  return (
    <svg className="ih-edit-arrow" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M4 4l8 8M12 5.5V12H5.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HeroBookingSentence({ b }: { b: SentenceBooking }) {
  const t = useTranslations("hero3");
  const tz = useTranslations("zin");
  const tb = useTranslations("booking");

  const field = (key: "from" | "to") => {
    const value = key === "from" ? b.from : b.to;
    const placeholder = key === "from" ? tz("phVertrek") : tz("phBestemming");
    const label = key === "from" ? tz("ariaVertrek") : tz("ariaBestemming");
    const open = b.activeField === key && b.suggestions.length > 0;
    // Lange namen krijgen een iets kleinere maat in plaats van een ongecontroleerde afbreking.
    const long = value.length > 14 ? "" : undefined;
    return (
      <>
        {/* Desktop: combobox */}
        <span className={`ih-field ih-desktop-only ${value ? "is-filled" : ""}`} data-long={value.length > 16 ? "" : undefined}>
          <span className="hz-autosize ih-autosize">
            <span aria-hidden className="hz-autosize-mirror ih-mirror">
              {value || placeholder}
            </span>
            <input
              className="ih-input"
              size={1}
              value={value}
              onChange={(e) => b.input(key, e.target.value)}
              onFocus={() => b.focusField(key)}
              onBlur={() => b.blurField(key)}
              onKeyDown={b.onKeyDown}
              placeholder={placeholder}
              aria-label={label}
              title={value.length > 18 ? value : undefined}
              role="combobox"
              aria-expanded={open}
              aria-controls={`ih-${key}-listbox`}
              aria-autocomplete="list"
              aria-activedescendant={b.activeField === key && b.activeIndex >= 0 ? `ih-${key}-option-${b.activeIndex}` : undefined}
              autoComplete="off"
              spellCheck={false}
            />
          </span>
          <EditArrow />
          {open && (
            <ul id={`ih-${key}-listbox`} role="listbox" className="ih-listbox">
              {b.suggestions.map((s, i) => (
                <li key={s.id} id={`ih-${key}-option-${i}`} role="option" aria-selected={i === b.activeIndex}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => b.choose(s)}
                    className={`ih-option ${i === b.activeIndex ? "is-active" : ""}`}
                  >
                    <SuggestionText s={s} active={i === b.activeIndex} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </span>
        {/* Mobiel: knop die de bestaande adres-sheet opent */}
        <button
          ref={key === "from" ? b.fromTriggerRef : b.toTriggerRef}
          type="button"
          className={`ih-token ih-mobile-only ${value ? "is-filled" : ""}`}
          data-long={long}
          aria-haspopup="dialog"
          aria-expanded={b.sheetField === key}
          aria-controls={`ih-${key}-sheet`}
          aria-label={value ? `${label}: ${value}` : `${label}: ${placeholder}`}
          onClick={() => b.openSheet(key)}
        >
          <span className="ih-token-text">{value || placeholder}</span>
          <EditArrow />
        </button>
      </>
    );
  };

  return (
    <>
      <div className="ih-sentence ih-enter ih-enter--sentence" role="group" aria-label={t("label")}>
        <span className="ih-line ih-line--lead">{t("voor")}</span>
        <span className="ih-line">{field("from")}</span>
        <span className="ih-line">
          <span className="ih-word">{t("tussen")}</span> {field("to")}
        </span>
      </div>
      {(["from", "to"] as const).map((key) => (
        <AddressSheet
          key={key}
          id={`ih-${key}-sheet`}
          open={b.sheetField === key}
          title={key === "from" ? tb("van") : tb("naar")}
          inputLabel={key === "from" ? tz("ariaVertrek") : tz("ariaBestemming")}
          value={key === "from" ? b.from : b.to}
          placeholder={key === "from" ? tz("phVertrek") : tz("phBestemming")}
          suggestions={b.sheetField === key ? b.suggestions : []}
          activeIndex={b.sheetField === key ? b.activeIndex : -1}
          onInput={(text) => b.input(key, text)}
          onKeyDown={b.onKeyDown}
          onChoose={b.choose}
          onClosed={() => b.onSheetClosed(key)}
          returnFocusRef={key === "from" ? b.fromTriggerRef : b.toTriggerRef}
        />
      ))}
    </>
  );
}
