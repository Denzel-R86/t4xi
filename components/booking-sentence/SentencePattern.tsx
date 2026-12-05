"use client";

import "@/components/horizon/horizon.css";
import "./booking-sentence.css";
import "@/components/booking/handoff/handoff.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import JourneyLine from "@/components/horizon/JourneyLine";
import { Odometer, usePrefersReducedMotion } from "@/components/horizon/motion";
import { Stamp, Dash } from "@/components/horizon/stamp";
import { useAddressSuggestions, type AddressSuggestion } from "@/components/shared/AddressAutocomplete";
import { sentenceDisplayLabel } from "@/components/shared/address-suggestions";
import { AddressSheet, SheetTrigger, SuggestionText } from "./AddressSheet";
import { DetailsSheet, DetailsTrigger, type RideDetails } from "./DetailsSheet";
import { InlineDetails } from "./InlineDetails";
import { reportQuoteVisible, useRouteQuote } from "@/components/shared/useRouteQuote";
import { useHidesStickyCta } from "@/components/sections/sticky-cta-visibility";
import { isTextEntry, quoteOutcomeKey, shouldRevealResult } from "@/lib/hero/hero-visibility";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { HANDOFF_HREF, rememberShownPrice, writeHandoff } from "@/lib/booking-handoff";
import { bookingRideKey, reportBookingStarted } from "@/lib/analytics-funnel";
import { navigateWithHandoffTransition } from "@/components/booking/handoff/view-transition";
import { isFutureAmsterdamDeparture, useIsDesktop } from "./sentence-env";
import { journeyStateFor, journeyTransition, type JourneyState } from "@/lib/horizon/journey-line-state";
import {
  JOURNEY_RUN_MS,
  priceRevealed,
  resultBusy,
  SENTENCE_DEFAULT_PASSENGERS,
} from "@/lib/hero/sentence-reveal";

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
  const router = useRouter();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [fromResolved, setFromResolved] = useState("");
  const [toResolved, setToResolved] = useState("");
  const [activeField, setActiveField] = useState<"from" | "to" | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  // PR 2.6: welk adresveld de mobiele sheet nu toont (alleen < 768px).
  const [sheetField, setSheetField] = useState<"from" | "to" | null>(null);
  const fromTriggerRef = useRef<HTMLButtonElement>(null);
  const toTriggerRef = useRef<HTMLButtonElement>(null);
  // 2026-08-19 (hotfix): datum, tijd en bagage zijn direct zichtbaar in de hero
  // (geen inklap-stap) en verplicht vóórdat er een prijs getoond of quote-API-
  // call gedaan wordt — zie components/shared/useRouteQuote.ts's `ready`-optie.
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [luggage, setLuggage] = useState("");
  // §6.2: passagiers in de zin (alleen zichtbaar vanaf 768px; daaronder 1, zoals
  // vóór 2.1). Zelfde grens als /boeken; de server beslist over handmatige review.
  const [passengers, setPassengers] = useState<number>(SENTENCE_DEFAULT_PASSENGERS);
  // PR 2.6b: mobiele sheet voor datum/tijd/passagiers/bagage.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsTriggerRef = useRef<HTMLButtonElement>(null);
  const details: RideDetails = { date, time, passengers, luggage };
  function commitDetails(d: RideDetails) {
    setDate(d.date);
    setTime(d.time);
    setPassengers(d.passengers);
    setLuggage(d.luggage);
  }

  // Eén gedeelde suggestiebron voor het actieve veld.
  const activeQuery = activeField === "from" ? from : activeField === "to" ? to : "";
  const { suggestions, clear } = useAddressSuggestions(activeQuery, activeField !== null);

  // Vrije tekst quoteert direct (bestaand gedrag), via de gedeelde quote-flow.
  const pickup = useMemo<AddressSuggestion | null>(
    () => {
      const label = fromResolved || from.trim();
      return label.length >= 3 ? { id: "hero-from", label, source: "free" } : null;
    },
    [from, fromResolved]
  );
  const dropoff = useMemo<AddressSuggestion | null>(
    () => {
      const label = toResolved || to.trim();
      return label.length >= 3 ? { id: "hero-to", label, source: "free" } : null;
    },
    [to, toResolved]
  );
  // Zelfde betekenis als de server-side check (volledig vertrekmoment, niet alleen de datum).
  const departureValid = Boolean(date) && Boolean(time) && isFutureAmsterdamDeparture(date, time);
  const addressesSet = Boolean(pickup && dropoff);
  const quoteReady = addressesSet && departureValid && Boolean(luggage);
  const quote = useRouteQuote(pickup, dropoff, { date, time, luggage, passengers, ready: quoteReady });
  const reducedMotion = usePrefersReducedMotion();
  const isDesktop = useIsDesktop();

  // §6.3/§6.4: JourneyLine volgt pickup/dropoff/quote. `arrived` alleen bij een
  // backend-bevestigde quote; de stap ernaartoe speelt één keer de reis (600ms),
  // daarna pas de prijs. Reduced motion of smal scherm: direct de eindstaat.
  const restState = journeyStateFor(quote, pickup, dropoff);
  const animateJourney = isDesktop && !reducedMotion;
  const [drawn, setDrawn] = useState<JourneyState>(restState);
  const [seenRest, setSeenRest] = useState(restState);
  if (restState !== seenRest) {
    setSeenRest(restState);
    setDrawn(journeyTransition(drawn, restState, { reducedMotion: !animateJourney }));
  }
  useEffect(() => {
    if (drawn !== "travelling") return;
    const id = window.setTimeout(() => setDrawn("arrived"), JOURNEY_RUN_MS);
    return () => window.clearTimeout(id);
  }, [drawn]);
  const showPrice = priceRevealed(quote.status, drawn);
  // Funnelmeting: het resultaat telt pas als het zichtbaar is (prijs na de
  // onthulling, of de offerte-op-aanvraag). Eén keer per rit per pagina.
  useEffect(() => {
    if ((quote.status === "ready" && showPrice) || quote.status === "onrequest") reportQuoteVisible(quote);
  }, [quote, showPrice]);
  const busy = resultBusy(quote.status, drawn);

  // F-14: de zin draagt de boekingshandeling zelf. De mobiele StickyCta wijkt als
  // de resultaatregel grotendeels in beeld is, of (< 768px) de zin eronder ligt.
  const rootRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  useHidesStickyCta(resultRef, rootRef);

  // F-14: op een smal scherm valt de uitkomst voor een nieuwe rit onder de vouw.
  // Dan schuift de pagina één keer precies genoeg om de resultaatregel te tonen
  // (zie shouldRevealResult). scrollIntoView verplaatst de focus niet. Bij
  // reduced motion springt de pagina zonder animatie: de positie is nodig om de
  // prijs te zien, de beweging niet.
  // De sleutel hoort bij de rit waarvoor de prijs is OPGEVRAAGD, niet bij de
  // huidige invoer: direct na een wijziging toont de hook nog één render lang de
  // oude uitkomst. Daarom onthouden we de rit op het moment dat de hook "loading"
  // meldt, en vormen we de sleutel pas als die aanvraag geland is.
  const pickupLabel = pickup?.label ?? "";
  const dropoffLabel = dropoff?.label ?? "";
  const requestedRide = useRef<{
    pickup: string;
    dropoff: string;
    date: string;
    time: string;
    luggage: string;
    passengers: number;
  } | null>(null);
  const lastHandledOutcome = useRef<string | null>(null);
  useEffect(() => {
    if (!quoteReady) {
      requestedRide.current = null;
      return;
    }
    if (quote.status === "loading") {
      requestedRide.current = { pickup: pickupLabel, dropoff: dropoffLabel, date, time, luggage, passengers };
      return;
    }
    const ride = requestedRide.current;
    const result = resultRef.current;
    const root = rootRef.current;
    if (!ride || !result || !root) return;
    const outcomeKey = quoteOutcomeKey({ status: quote.status, ...ride });
    if (outcomeKey === null) return;
    const r = result.getBoundingClientRect();
    const active = document.activeElement as HTMLElement | null;
    const reveal = shouldRevealResult({
      key: outcomeKey,
      lastHandledKey: lastHandledOutcome.current,
      resultTop: r.top,
      resultBottom: r.bottom,
      sentenceTop: root.getBoundingClientRect().top,
      viewportHeight: window.visualViewport?.height ?? window.innerHeight,
      // Een open sheet (PR 2.6/2.6b) is ook invoer: de pagina eronder schuift niet.
      textEntryFocused:
        Boolean(active?.closest("dialog[open]")) ||
        isTextEntry(
          active && {
            tagName: active.tagName,
            type: active.getAttribute("type"),
            role: active.getAttribute("role"),
            isContentEditable: active.isContentEditable,
          }
        ),
    });
    lastHandledOutcome.current = outcomeKey;
    if (reveal) result.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, [quote.status, quoteReady, pickupLabel, dropoffLabel, date, time, luggage, passengers, reducedMotion]);

  // Moment waarop de server deze quote gaf: de voorlopige prijs op /boeken
  // verloopt met de quote, niet met het klikmoment.
  const quoteReadyAt = useRef(0);
  useEffect(() => {
    if (quote.status === "ready") quoteReadyAt.current = Date.now();
  }, [quote]);

  // §7 (PR 2.3): nooit een adres in de href. Is de zin compleet, dan gaat de rit
  // via de handoff (sessionStorage) naar /boeken?h=1; anders de publieke route.
  // Zonder JS bestaat er geen ingevulde zin, dus ook geen adres om te lekken.
  const href = quoteReady && pickup && dropoff ? HANDOFF_HREF : confirmHref;
  // Zolang adressen al bekend zijn maar datum/tijd/bagage nog niet compleet zijn,
  // is "Bevestig" bewust niet-navigeerbaar — de klant moet de zin eerst afmaken.
  function onConfirmClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (addressesSet && !quoteReady) {
      e.preventDefault();
      return;
    }
    if (!quoteReady || !pickup || !dropoff) return;
    reportBookingStarted(bookingRideKey({ pickup: pickup.label, dropoff: dropoff.label, date, time }), {
      airport: Boolean(quote.airport?.isTransfer),
      price_kind: quote.status === "ready" ? "vaste_prijs" : "op_aanvraag",
    });
    const quoteId = quote.status === "ready" ? quote.quoteId : null;
    const written = writeHandoff({
      pickup: pickup.label,
      dropoff: dropoff.label,
      date,
      time,
      persons: passengers,
      luggage,
      quoteId,
    });
    // Storage geweigerd: /boeken?h=1 opent dan een leeg formulier (geen adres in de URL).
    if (!written) return;
    if (quote.status === "ready") rememberShownPrice(quote.quoteId, quote.price, quoteReadyAt.current || Date.now());
    // Nieuw tabblad/venster (modifier of middelklik): gewone link-navigatie.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigateWithHandoffTransition(() => router.push(HANDOFF_HREF));
  }

  function choose(s: AddressSuggestion) {
    // F-16: de zin TOONT een bekende plek met zijn naam; de volledige `label`
    // blijft de waarde voor quote en handoff (fromResolved/toResolved).
    const shortLabel = sentenceDisplayLabel(s);
    if (activeField === "from") {
      setFrom(shortLabel);
      setFromResolved(s.label);
    } else if (activeField === "to") {
      setTo(shortLabel);
      setToResolved(s.label);
    }
    clear();
    setActiveIndex(-1);
    setActiveField(null);
    setSheetField(null);
  }

  function openSheet(field: "from" | "to") {
    setActiveIndex(-1);
    setActiveField(field);
    setSheetField(field);
  }
  // De native 'close' komt asynchroon: is intussen de andere sheet geopend,
  // dan mag deze melding die niet sluiten.
  const onSheetClosed = useCallback(
    (field: "from" | "to") => {
      setSheetField((f) => (f === field ? null : f));
      setActiveField((f) => (f === field ? null : f));
    },
    []
  );
  // Wordt het venster breder dan 768px terwijl de sheet open is: sluiten.
  if (isDesktop && sheetField !== null) setSheetField(null);
  if (isDesktop && detailsOpen) setDetailsOpen(false);

  function onKeyDown(e: React.KeyboardEvent) {
    if (suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (e.key === "Escape") {
      clear();
      setActiveIndex(-1);
    }
  }

  const blank = (
    field: "from" | "to",
    value: string,
    set: (v: string) => void,
    clearResolved: () => void,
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
        onChange={(e) => {
          set(e.target.value);
          clearResolved();
          setActiveIndex(-1);
        }}
        onFocus={() => setActiveField(field)}
        onBlur={() => setTimeout(() => { setActiveField((f) => (f === field ? null : f)); clear(); }, 150)}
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
        <span className="max-md:hidden">{t("voor")}</span> {blank("from", from, setFrom, () => setFromResolved(""), t("phVertrek"), t("ariaVertrek"), tb("van"))}{" "}
        {/* Flex met max-breedte: bij een lang adres krimpt het veld (tekst scrolt in
            het veld) in plaats van buiten de kolom te lopen. */}
        <span className="md:inline-flex md:max-w-full md:items-baseline md:whitespace-nowrap">
          <span className="max-md:hidden md:mr-[0.3em]">{t("tussen")}</span>{" "}
          {blank("to", to, setTo, () => setToResolved(""), t("phBestemming"), t("ariaBestemming"), tb("naar"))}<span className="max-md:hidden">.</span>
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
          onInput={(text) => {
            (field === "from" ? setFrom : setTo)(text);
            (field === "from" ? setFromResolved : setToResolved)("");
            setActiveIndex(-1);
          }}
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
          fromMeta={pickup && time ? time : undefined}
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
