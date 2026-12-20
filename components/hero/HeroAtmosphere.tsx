/*
 * Lagen 03–04 — voorbijschuivende lichten en het opstijgende vliegtuig, plus
 * het glas zelf (tint + reflectie). Alleen CSS-animatie (hero.css): geen
 * canvas, geen 3D, geen JS-lus. Verre lichten bewegen traag, nabije snel; het
 * interieur ervoor staat stil. Pauzeert via [data-motion="paused"] op de hero
 * (pauzeknop, buiten beeld, tabblad verborgen, reduced motion, Data Saver).
 * Decoratief: aria-hidden.
 */

const FAR_LIGHTS = [
  { top: 61.5, size: 7, dur: 34, delay: -3 },
  { top: 63, size: 5, dur: 41, delay: -17 },
  { top: 60.2, size: 9, dur: 37, delay: -26 },
  { top: 64.4, size: 4, dur: 46, delay: -9 },
  { top: 62.6, size: 6, dur: 39, delay: -33 },
];

const NEAR_STREAKS = [
  { top: 71, dur: 11, delay: -2 },
  { top: 74.5, dur: 15, delay: -9 },
];

export function HeroAtmosphere({ airport }: { airport: boolean }) {
  return (
    <div className="ih-atmosphere" aria-hidden="true">
      {airport && (
        <span className="ih-plane">
          <svg viewBox="0 0 48 16" width="44" height="15" focusable="false">
            <path
              d="M2 9.2 L18 8.4 L26 2.6 L29.4 2.6 L24.6 8.2 L38 7.6 L42.6 4.4 L45 4.4 L43 8 L45.4 9.6 L24.8 10.6 L28.6 14.4 L25.4 14.4 L17.6 10.8 L2.4 10.2 Z"
              fill="rgba(16,23,30,0.85)"
            />
          </svg>
          <span className="ih-plane-light ih-plane-light--beacon" />
          <span className="ih-plane-light ih-plane-light--wing" />
        </span>
      )}
      {FAR_LIGHTS.map((l, i) => (
        <span
          key={`f${i}`}
          className="ih-far-light"
          style={{ top: `${l.top}%`, width: l.size, height: l.size, animationDuration: `${l.dur}s`, animationDelay: `${l.delay}s` }}
        />
      ))}
      {NEAR_STREAKS.map((s, i) => (
        <span
          key={`n${i}`}
          className="ih-near-streak"
          style={{ top: `${s.top}%`, animationDuration: `${s.dur}s`, animationDelay: `${s.delay}s` }}
        />
      ))}
    </div>
  );
}

/** Het glas: lichte tint en een reflectie die heel langzaam verschuift. */
export function HeroGlass() {
  return (
    <div className="ih-glass" aria-hidden="true">
      <span className="ih-glass-reflection" />
    </div>
  );
}
