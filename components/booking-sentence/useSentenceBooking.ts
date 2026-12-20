"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrefersReducedMotion } from "@/components/horizon/motion";
import { useAddressSuggestions, type AddressSuggestion } from "@/components/shared/AddressAutocomplete";
import { sentenceDisplayLabel } from "@/components/shared/address-suggestions";
import type { RideDetails } from "./DetailsSheet";
import { reportQuoteVisible, useRouteQuote } from "@/components/shared/useRouteQuote";
import { useHidesStickyCta } from "@/components/sections/sticky-cta-visibility";
import { isTextEntry, quoteOutcomeKey, shouldRevealResult } from "@/lib/hero/hero-visibility";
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
 * De ENIGE bron van boekingsstatus voor de boekingszin (Immersive Hero 3.0,
 * 20-12-2026). Tot dan stond deze logica in SentencePattern.tsx; de logica is
 * ongewijzigd verhuisd, zodat de klassieke zin (SentencePattern) en de
 * immersive hero (components/hero/) exact dezelfde keten gebruiken:
 * gedeelde suggesties (useAddressSuggestions), gedeelde prijsaanvraag
 * (useRouteQuote), dezelfde JourneyLine-staat, dezelfde reveal-scroll (H-1),
 * dezelfde funnelmeting en dezelfde handoff naar /boeken (sessionStorage,
 * nooit een adres in de URL). Alleen presentatie verschilt per variant.
 *
 * Enige toevoeging: `toChoice`/`fromChoice` — de laatst BEVESTIGDE suggestie
 * per veld (null bij vrije tekst). De immersive hero kiest daarmee een
 * bestemmingsscène; de waarde gaat nergens naar prijs, quote of handoff.
 */
export function useSentenceBooking({
  confirmHref = "/boeken",
  displayLabel = sentenceDisplayLabel,
}: {
  confirmHref?: string;
  /** Welke naam de zin TOONT voor een gekozen suggestie (de waarde blijft `label`). */
  displayLabel?: (s: AddressSuggestion) => string;
} = {}) {
  const router = useRouter();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [fromResolved, setFromResolved] = useState("");
  const [toResolved, setToResolved] = useState("");
  const [fromChoice, setFromChoice] = useState<AddressSuggestion | null>(null);
  const [toChoice, setToChoice] = useState<AddressSuggestion | null>(null);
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
  // §6.2: passagiers in de zin. Zelfde grens als /boeken; de server beslist over handmatige review.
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
    const shortLabel = displayLabel(s);
    if (activeField === "from") {
      setFrom(shortLabel);
      setFromResolved(s.label);
      setFromChoice(s);
    } else if (activeField === "to") {
      setTo(shortLabel);
      setToResolved(s.label);
      setToChoice(s);
    }
    clear();
    setActiveIndex(-1);
    setActiveField(null);
    setSheetField(null);
  }

  /** Vrije tekst in een veld: de bevestigde keuze (en de opgeloste label) vervallen. */
  function input(field: "from" | "to", text: string) {
    if (field === "from") {
      setFrom(text);
      setFromResolved("");
      setFromChoice(null);
    } else {
      setTo(text);
      setToResolved("");
      setToChoice(null);
    }
    setActiveIndex(-1);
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

  function focusField(field: "from" | "to") {
    setActiveField(field);
  }
  function blurField(field: "from" | "to") {
    setTimeout(() => {
      setActiveField((f) => (f === field ? null : f));
      clear();
    }, 150);
  }

  return {
    // adresvelden
    from,
    to,
    fromChoice,
    toChoice,
    activeField,
    activeIndex,
    suggestions,
    sheetField,
    fromTriggerRef,
    toTriggerRef,
    input,
    choose,
    openSheet,
    onSheetClosed,
    onKeyDown,
    focusField,
    blurField,
    // ritdetails
    details,
    commitDetails,
    detailsOpen,
    setDetailsOpen,
    detailsTriggerRef,
    // uitkomst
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
    isDesktop,
    reducedMotion,
  };
}

export type SentenceBooking = ReturnType<typeof useSentenceBooking>;
