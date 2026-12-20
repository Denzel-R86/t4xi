import type { JourneyState } from "@/lib/horizon/journey-line-state";

/*
 * Laag 04 — de routelijn als merkelement (Immersive Hero 3.0).
 *
 * Eén dunne SVG-boog (1,25px, doorschijnend champagne) in de lucht rechtsboven,
 * ver van de zin. Hij volgt dezelfde JourneyLine-staat als de klassieke zin
 * (lib/horizon/journey-line-state.ts): idle = gestippeld en stil; origin =
 * vertrekpunt licht op; travelling = de lijn tekent zich; arrived = doorgetrokken
 * met aankomstpunt. Herbruikbaar elders: alleen `state` en kleur via CSS.
 * Decoratief (aria-hidden): de route staat voor hulptechnologie al in de zin.
 */
export function HeroRouteAnimation({ state, className = "" }: { state: JourneyState; className?: string }) {
  return (
    <svg
      className={`ih-route ${className}`}
      data-state={state}
      viewBox="0 0 400 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path className="ih-route-guide" d="M8 148 C 110 40, 290 20, 392 70" pathLength={1} />
      <path className="ih-route-draw" d="M8 148 C 110 40, 290 20, 392 70" pathLength={1} />
      <circle className="ih-route-origin" cx="8" cy="148" r="3" />
      <circle className="ih-route-dest" cx="392" cy="70" r="3" />
    </svg>
  );
}
