"use client";

import "@/components/horizon/horizon.css";
import "./booking-sentence.css";
import "@/components/booking/handoff/handoff.css";
import Button from "@/components/ui/Button";
import JourneyLine from "@/components/horizon/JourneyLine";
import { Odometer } from "@/components/horizon/motion";
import { Stamp, Dash } from "@/components/horizon/stamp";
import { AddressSheet, SheetTrigger, SuggestionText } from "./AddressSheet";
import { DetailsSheet, DetailsTrigger } from "./DetailsSheet";
import { InlineDetails } from "./InlineDetails";
import { useTranslations } from "next-intl";
import { useSentenceBooking } from "./useSentenceBooking";

/*
 * Booking sentence 2.0 — desktop (Experience 2.0 PR 2.1, masterplan §6.1–6.4, 6.6).
 * Vanaf 768px: interactieve tekst (booking-sentence.css), passagiers in de zin,
 * JourneyLine onder de zin en de prijsreveal na de reis. Onder 768px (PR 2.6,
 * §6.5): gestapelde "Van / Naar"-regels die een bottom sheet met de gedeelde
 * suggesties openen (AddressSheet.tsx); passagiers staan ook daar in de zin.
 * De boekingszin óp de lijn: "Ik reis van ___ naar ___." — het antwoord is de
 *  vaste prijs uit de echte Pricing Engine. Confirm leidt naar de volledige
 *  boekingsflow mét de ingevulde rit via de handoff (§7, lib/booking-handoff.ts):
 *  de adressen gaan via sessionStorage, nooit via de URL.
 *  Suggesties en prijs komen uit de GEDEELDE bronnen (useAddressSuggestions,
 *  useRouteQuote): dit is dezelfde keten als het boekingsformulier, alleen in
 *  zin-presentatie. Vrije tekst blijft toegestaan.
 *  PR 2.6b: < 768px opent de regel datum/tijd/passagiers/bagage één sheet
 *  (DetailsSheet.tsx); de inline velden zijn er alleen vanaf 768px. */
export function SentencePattern({ confirmHref = "/boeken" }: { confirmHref?: string }) {
  const t = useTranslations("zin");
  const tb = useTranslations("booking");
  // Alle boekingsstatus en -logica: useSentenceBooking.ts (gedeeld met de immersive hero).
  const b = useSentenceBooking({ confirmHref });
  const {
    from,
    to,
    activeField,
    activeIndex,
    suggestions,
    sheetField,
    fromTriggerRef,
    toTriggerRef,
    choose,
    openSheet,
    onSheetClosed,
    onKeyDown,
    details,
    commitDetails,
    detailsOpen,
    setDetailsOpen,
    detailsTriggerRef,
    pickup,
    dropoff,
    addressesSet,
    quoteReady,
    quote,
    drawn,
    showPrice,
    busy,
    rootRef,
    resultRef,
    href,
    onConfirmClick,
  } = b;

  const blank = (
    field: "from" | "to",
    value: string,
    placeholder: string,
    label: string,
    rowLabel: string
  ) => (
    <>
    <span className="hz-focus inline-block min-w-0 max-w-full align-baseline max-md:hidden md:relative">
      <span className="hz-autosize">
      <span aria-hidden className={`hz-autosize-mirror font-display ${value ? "font-medium" : "font-light"}`}>
        {value || placeholder}
      </span>
      <input
        className="hz-blank font-display font-medium"
        size={1}
        value={value}
        onChange={(e) => b.input(field, e.target.value)}
        onFocus={() => b.focusField(field)}
        onBlur={() => b.blurField(field)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={label}
        role="combobox"
        aria-expanded={activeField === field && suggestions.length > 0}
        aria-controls={`hero-${field}-listbox`}
        aria-autocomplete="list"
        aria-activedescendant={
          activeField === field && activeIndex >= 0 ? `hero-${field}-option-${activeIndex}` : undefined
        }
        autoComplete="off"
      />
      </span>
      {activeField === field && suggestions.length > 0 && (
        <ul
          id={`hero-${field}-listbox`}
          role="listbox"
          className="absolute inset-x-0 z-30 mt-2 overflow-hidden rounded-field border border-line bg-card text-left shadow-card md:right-auto md:top-full md:w-max md:min-w-[280px] md:max-w-[90vw]"
        >
          {suggestions.map((s, i) => (
            <li key={s.id} id={`hero-${field}-option-${i}`} role="option" aria-selected={i === activeIndex}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
                className={`block min-h-11 w-full px-4 py-3 text-left text-sm font-normal transition-colors ${
                  i === activeIndex ? "bg-accent text-white" : "text-ink hover:bg-fog"
                }`}
              >
                <SuggestionText s={s} active={i === activeIndex} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
    <SheetTrigger
      id={`hero-${field}-trigger`}
      label={rowLabel}
      value={value}
      placeholder={placeholder}
      expanded={sheetField === field}
      controls={`hero-${field}-sheet`}
      onOpen={() => openSheet(field)}
      triggerRef={field === "from" ? fromTriggerRef : toTriggerRef}
    />
    </>
  );

  return (
    <div ref={rootRef} className="hz-sentence border-t border-ink/30 pt-5">
      {/* Bewust een <div>, geen <p>: de invulvelden dragen een <ul>-listbox en
          een <ul> mag in HTML niet binnen een <p> (hydration-fout). */}
      {/* Onder md hangt de suggestielijst aan deze zin (F-15): volle zinsbreedte,
          verticaal direct onder de regel van het veld (statische positie, geen
          `top`), zodat hij op 375 niet buiten de viewport loopt. Vanaf md hangt
          hij weer aan het veld zelf. */}
      <div className="hz-sentence-text relative font-display text-[clamp(20px,2.6vw,30px)] font-light leading-[1.6] text-ink md:static">
        {/* Opmaak (05-12-2026): "naar" blijft bij de bestemming en de punt bij het
            laatste woord, zodat er geen los woord of losse punt op een regel staat. */}
        <span className="max-md:hidden">{t("voor")}</span> {blank("from", from, t("phVertrek"), t("ariaVertrek"), tb("van"))}{" "}
        {/* Flex met max-breedte: bij een lang adres krimpt het veld (tekst scrolt in
            het veld) in plaats van buiten de kolom te lopen. */}
        <span className="md:inline-flex md:max-w-full md:items-baseline md:whitespace-nowrap">
          <span className="max-md:hidden md:mr-[0.3em]">{t("tussen")}</span>{" "}
          {blank("to", to, t("phBestemming"), t("ariaBestemming"), tb("naar"))}<span className="max-md:hidden">.</span>
        </span>
      </div>
      <InlineDetails
        details={details}
        onChange={(d) => commitDetails({ ...details, ...d })}
      />
      <DetailsTrigger details={details} expanded={detailsOpen} onOpen={() => setDetailsOpen(true)} triggerRef={detailsTriggerRef} />
      <DetailsSheet
        open={detailsOpen}
        details={details}
        onCommit={commitDetails}
        onClosed={() => setDetailsOpen(false)}
        returnFocusRef={detailsTriggerRef}
      />
      {(["from", "to"] as const).map((field) => (
        <AddressSheet
          key={field}
          id={`hero-${field}-sheet`}
          open={sheetField === field}
          title={field === "from" ? tb("van") : tb("naar")}
          inputLabel={field === "from" ? t("ariaVertrek") : t("ariaBestemming")}
          value={field === "from" ? from : to}
          placeholder={field === "from" ? t("phVertrek") : t("phBestemming")}
          suggestions={sheetField === field ? suggestions : []}
          activeIndex={sheetField === field ? activeIndex : -1}
          onInput={(text) => b.input(field, text)}
          onKeyDown={onKeyDown}
          onChoose={choose}
          onClosed={() => onSheetClosed(field)}
          returnFocusRef={field === "from" ? fromTriggerRef : toTriggerRef}
        />
      ))}
      {/* §6.3: JourneyLine onder de zin (desktop). Met twee adressen draagt hij
          het route-label voor schermlezers; daarvoor is hij decoratief. */}
      <div className="hz-sentence-journey hx-handoff-journey mt-5 hidden md:block">
        <JourneyLine
          state={drawn}
          from={pickup ? from.trim() || pickup.label : undefined}
          to={dropoff ? to.trim() || dropoff.label : undefined}
          fromMeta={pickup && details.time ? details.time : undefined}
          decorative={!(pickup && dropoff)}
          label={pickup && dropoff ? t("routeLabel", { from: from.trim() || pickup.label, to: to.trim() || dropoff.label }) : undefined}
        />
      </div>
      <div
        ref={resultRef}
        className="mt-4 flex scroll-mb-4 flex-wrap items-baseline gap-x-7 gap-y-3"
        aria-live="polite"
        aria-busy={busy}
      >
        {quote.status === "ready" && showPrice && quoteReady ? (
          // De prijs is de uitkomst van de zin: groot en duidelijk, niet als bijschrift.
          <div className="flex basis-full flex-col gap-1" data-hero-price>
            <span className="text-eyebrow font-medium uppercase tracking-[0.14em] text-stone">{t("vastePrijs")}</span>
            <span className="flex flex-wrap items-baseline gap-x-3">
              <b className="hx-handoff-price font-display text-[clamp(36px,4.2vw,52px)] font-semibold leading-none tracking-tight text-ink">
                €&nbsp;
                <Odometer value={quote.price} />
              </b>
              <span className="text-sm text-secondary">{t("inclBtwVast")}</span>
            </span>
          </div>
        ) : (
          <Stamp>
          {addressesSet && !quoteReady ? (
            <>{t("kiesDatumTijdBagage")}</>
          ) : quote.status === "ready" && showPrice ? (
            <>{t("vastePrijs")}</>
          ) : busy ? (
            <>{t("berekenen")}</>
          ) : quote.status === "onrequest" ? (
            <>
              {t("opAanvraag")}<Dash />{t("opAanvraagNa")}
            </>
          ) : quote.status === "error" ? (
            quote.reason === "rate_limited" ? (
              <>{t("rateLimited")}<Dash />{t("rateLimitedNa")}</>
            ) : (
              <>{t("fout")}<Dash />{t("foutNa")}</>
            )
          ) : (
            <>
              {t("leeg")}<Dash />{t("leegNa")}
            </>
          )}
          </Stamp>
        )}
        {/* §13e: primaire boekingsactie = Button v2 `primary` (gevuld). */}
        <Button
          href={href}
          variant="primary"
          onClick={onConfirmClick}
          aria-disabled={addressesSet && !quoteReady}
        >
          {quote.status === "ready" && showPrice && quoteReady ? t("boekDezeRit") : t("bevestig")}
        </Button>
      </div>
    </div>
  );
}
