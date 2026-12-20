"use client";

import { getImageProps } from "next/image";
import { useEffect, useRef, useState } from "react";
import { preload as preloadImage } from "react-dom";
import { HERO_SCENES, type HeroSceneConfig, type HeroSceneId } from "@/lib/hero/hero-scenes";

/*
 * Lagen 01–02 — lucht/atmosfeer en de bestemming (Immersive Hero 3.0).
 *
 * Een scène met foto toont die als <picture> (eigen mobiele uitsnede). Een
 * scène zonder foto is een gerenderde nachtscène: lucht, horizongloed in de
 * lichtkleur van de bestemming en onscherpe lichtjes (zoals door glas bij
 * snelheid). Wisselen gebeurt alleen na een bevestigde bestemming: de nieuwe
 * scène laadt eerst (decode), pas dan crossfade; de huidige blijft staan tot
 * de nieuwe er is. Laadt een foto niet, dan de `fallback`-scène.
 */

const CROSSFADE_MS = 900;

function photoProps(scene: HeroSceneConfig, priority: boolean) {
  if (!scene.desktopPoster || !scene.mobilePoster || !scene.posterSize) return null;
  // Next 16 staat standaard alleen quality 75 toe (images.qualities); expliciet om stil afronden te voorkomen.
  const common = { alt: "", priority, quality: 75 } as const;
  const desktop = getImageProps({
    ...common,
    src: scene.desktopPoster,
    width: scene.posterSize.desktop[0],
    height: scene.posterSize.desktop[1],
    sizes: "100vw",
  }).props;
  const mobile = getImageProps({
    ...common,
    src: scene.mobilePoster,
    width: scene.posterSize.mobile[0],
    height: scene.posterSize.mobile[1],
    sizes: "100vw",
  }).props;
  return { desktop, mobile };
}

/** Wacht tot de juiste kandidaat (zelfde srcset/sizes) gedecodeerd is. */
function preload(scene: HeroSceneConfig): Promise<boolean> {
  const p = photoProps(scene, false);
  if (!p) return Promise.resolve(true);
  const mobile = window.matchMedia("(max-width: 767px)").matches;
  const src = mobile ? p.mobile : p.desktop;
  const img = new Image();
  if (src.srcSet) img.srcset = src.srcSet;
  if (src.sizes) img.sizes = src.sizes;
  img.src = src.src;
  return img.decode().then(
    () => true,
    () => false
  );
}

function ScenePhoto({ scene, priority }: { scene: HeroSceneConfig; priority: boolean }) {
  const p = photoProps(scene, priority);
  if (!p) return null;
  if (priority) {
    // Alleen de eerste poster: vroeg ontdekt (in <head>), per breakpoint precies
    // één kandidaat. getImageProps doet dit in Next 16 niet voor <picture>.
    preloadImage(p.mobile.src, { as: "image", imageSrcSet: p.mobile.srcSet, imageSizes: p.mobile.sizes, media: "(max-width: 767px)", fetchPriority: "high" });
    preloadImage(p.desktop.src, { as: "image", imageSrcSet: p.desktop.srcSet, imageSizes: p.desktop.sizes, media: "(min-width: 768px)", fetchPriority: "high" });
  }
  const { x, y } = scene.focalPoint;
  const { style: _s, ...desktop } = p.desktop;
  return (
    <picture>
      <source media="(max-width: 767px)" srcSet={p.mobile.srcSet} sizes={p.mobile.sizes} />
      <img
        {...desktop}
        alt=""
        className="ih-photo"
        style={{ objectPosition: `${x * 100}% ${y * 100}%` }}
        decoding={priority ? "sync" : "async"}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
      />
    </picture>
  );
}

/** Deterministische lichtjes per scène (zelfde HTML op server en client). */
function bokeh(seed: string, count: number) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  return Array.from({ length: count }, () => ({
    x: Math.round(rnd() * 1000) / 10,
    y: Math.round((52 + rnd() * 16) * 10) / 10,
    s: Math.round(4 + rnd() * 18),
    o: Math.round((0.25 + rnd() * 0.55) * 100) / 100,
    warm: rnd() > 0.35,
  }));
}

function RenderedScene({ scene }: { scene: HeroSceneConfig }) {
  return (
    <div className="ih-rendered" style={{ ["--ih-glow" as string]: scene.glow }}>
      <span className="ih-sky" />
      <span className="ih-horizon-glow" />
      <span className="ih-skyline" />
      {bokeh(scene.id, 22).map((b, i) => (
        <span
          key={i}
          className={`ih-bokeh ${b.warm ? "ih-bokeh--warm" : ""}`}
          style={{ left: `${b.x}%`, top: `${b.y}%`, width: b.s, height: b.s, opacity: b.o }}
        />
      ))}
      <span className="ih-ground" />
    </div>
  );
}

function SceneLayer({ id, priority }: { id: HeroSceneId; priority: boolean }) {
  const scene = HERO_SCENES[id];
  return (
    <div className="ih-scene-layer" data-scene={id}>
      {scene.desktopPoster ? (
        <>
          <span className="ih-sky ih-sky--photo" />
          <ScenePhoto scene={scene} priority={priority} />
        </>
      ) : (
        <RenderedScene scene={scene} />
      )}
    </div>
  );
}

export function HeroScene({ sceneId, priority = false }: { sceneId: HeroSceneId; priority?: boolean }) {
  // `current` staat zichtbaar; `incoming` faadt erover zodra hij geladen is.
  const [current, setCurrent] = useState<HeroSceneId>(sceneId);
  const [incoming, setIncoming] = useState<HeroSceneId | null>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (sceneId === current && incoming === null) return;
    let cancelled = false;
    const target = HERO_SCENES[sceneId];
    preload(target).then((ok) => {
      if (cancelled) return;
      const next = ok ? sceneId : target.fallback;
      if (next === current) {
        setIncoming(null);
        return;
      }
      setIncoming(next);
    });
    return () => {
      cancelled = true;
    };
    // `current`/`incoming` bewust niet als afhankelijkheid: alleen een nieuwe
    // bevestigde scène start een wissel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId]);

  useEffect(() => {
    if (incoming === null) return;
    const id = window.setTimeout(() => {
      setCurrent(incoming);
      setIncoming(null);
    }, CROSSFADE_MS);
    return () => window.clearTimeout(id);
  }, [incoming]);

  return (
    <div className="ih-scene" data-current-scene={incoming ?? current}>
      <SceneLayer key={current} id={current} priority={priority && current === sceneId} />
      {incoming && (
        <div className="ih-scene-incoming" key={`in-${incoming}`}>
          <SceneLayer id={incoming} priority={false} />
        </div>
      )}
    </div>
  );
}
