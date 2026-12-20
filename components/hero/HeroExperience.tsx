"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { useSentenceBooking } from "@/components/booking-sentence/useSentenceBooking";
import { DEFAULT_HERO_SCENE, HERO_SCENES, heroDisplayLabel, sceneForSuggestion, type HeroSceneId } from "@/lib/hero/hero-scenes";
import { sentenceDisplayLabel } from "@/components/shared/address-suggestions";
import type { AddressSuggestion } from "@/components/shared/AddressAutocomplete";
import { timeOfDayFor } from "@/lib/hero/time-of-day";
import { HeroScene } from "./HeroScene";
import { HeroAtmosphere, HeroGlass } from "./HeroAtmosphere";
import { HeroInterior } from "./HeroInterior";
import { HeroRouteAnimation } from "./HeroRouteAnimation";
import { HeroBookingSentence } from "./HeroBookingSentence";
import { HeroTripDetails } from "./HeroTripDetails";
import { HeroPriceButton } from "./HeroPriceButton";

/*
 * Het interactieve deel van de immersive hero. Eén bron van boekingsstatus
 * (useSentenceBooking); scène en tijd van de dag zijn er puur van AFGELEID en
 * gaan nergens heen. Beweging pauzeert bij: de pauzeknop, hero buiten beeld,
 * tabblad verborgen, Data Saver (navigator.connection.saveData) en — via CSS —
 * prefers-reduced-motion.
 */

const noop = () => () => {};
function useSaveData(): boolean {
  return useSyncExternalStore(
    noop,
    () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData),
    () => false
  );
}

function subscribeVisibility(cb: () => void) {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}
function usePageHidden(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.hidden, () => false);
}

const heroLabel = (s: AddressSuggestion) => heroDisplayLabel(s, sentenceDisplayLabel);

export function HeroExperience({ h1 }: { h1: string }) {
  const t = useTranslations("hero3");
  const b = useSentenceBooking({ displayLabel: heroLabel });
  const { toChoice, details, rootRef, drawn } = b;

  // Scène: alleen na een bevestigde bestemming; vrije tekst laat de scène staan.
  const [sceneId, setSceneId] = useState<HeroSceneId>(DEFAULT_HERO_SCENE);
  const [seenChoice, setSeenChoice] = useState(toChoice);
  if (toChoice !== seenChoice) {
    setSeenChoice(toChoice);
    const next = sceneForSuggestion(toChoice);
    if (next) setSceneId(next);
  }
  const tod = timeOfDayFor(details.date, details.time);

  // Beweging
  const sectionRef = useRef<HTMLElement>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const hidden = usePageHidden();
  const saveData = useSaveData();
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setOffscreen(!entry.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const motion = saveData ? "static" : userPaused || offscreen || hidden ? "paused" : "running";

  const scene = HERO_SCENES[sceneId];

  return (
    <section
      ref={sectionRef}
      className="ih"
      data-hero-variant="immersive"
      data-tod={tod}
      data-scene={sceneId}
      data-scene-kind={scene.desktopPoster ? "photo" : "rendered"}
      data-motion={motion}
      aria-labelledby="ih-title"
    >
      <div className="ih-contrast" aria-hidden="true" />
      <div className="ih-content">
        <h1 id="ih-title" className="ih-eyebrow ih-enter ih-enter--logo">
          {h1}
        </h1>
        <div ref={rootRef} className="ih-booking">
          <HeroBookingSentence b={b} />
          <div className="ih-stage" role="img" aria-label={t("raamAlt")}>
            <HeroScene sceneId={sceneId} priority />
            <span className="ih-grade" aria-hidden="true" />
            <HeroAtmosphere airport={scene.airport} />
            <HeroRouteAnimation state={drawn} />
            <HeroGlass />
            <HeroInterior variant="desktop" />
            <HeroInterior variant="mobile" />
          </div>
          <HeroTripDetails b={b} />
          <HeroPriceButton b={b} />
        </div>
        <div className="ih-signature ih-enter ih-enter--cta">
          <p className="ih-brandline">{t("merkregel")}</p>
          {motion !== "static" && (
            <button
              type="button"
              className="ih-motion-toggle"
              aria-pressed={userPaused}
              onClick={() => setUserPaused((p) => !p)}
            >
              <span aria-hidden="true" className="ih-motion-icon" data-paused={userPaused} />
              <span>{userPaused ? t("hervat") : t("pauzeer")}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
