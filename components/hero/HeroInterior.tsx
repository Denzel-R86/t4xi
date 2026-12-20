import { WINDOW_PATH } from "./hero-config";

/*
 * Laag 05 — interieur + raamkader (Immersive Hero 3.0).
 *
 * Getekend, niet gefotografeerd: een donker EV-interieur bij weinig licht is
 * vooral vorm, verloop en één lijn licht. Zo is het interieur scherp op elke
 * breedte, weegt het een paar kilobyte en hoeft er geen interieurfoto met
 * transparant raam gelicenseerd te worden. Het raam is een gat in de vorm
 * (evenodd); alles daarachter (lucht, scène, lichten) zie je erdoorheen.
 *
 * Coördinaten in 0–100 met preserveAspectRatio="none": de vorm rekt mee met de
 * compositie; lijnen houden hun dikte (vector-effect non-scaling-stroke).
 * Decoratief: aria-hidden. Het interieur beweegt nooit.
 */
export function HeroInterior({ variant }: { variant: "desktop" | "mobile" }) {
  const win = WINDOW_PATH[variant];
  const id = `ih-${variant}`;
  return (
    <div className={`ih-interior ih-interior--${variant}`} aria-hidden="true">
      <svg className="ih-interior-frame" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
        <defs>
          <linearGradient id={`${id}-trim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0c1116" />
            <stop offset="0.55" stopColor="#121920" />
            <stop offset="0.8" stopColor="#161e26" />
            <stop offset="1" stopColor="#080b0f" />
          </linearGradient>
          <radialGradient id={`${id}-pillar`} cx="0.08" cy="0.35" r="0.5">
            <stop offset="0" stopColor="#1c252e" stopOpacity="0.9" />
            <stop offset="1" stopColor="#1c252e" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={`M0 0H100V100H0Z ${win}`} fillRule="evenodd" fill={`url(#${id}-trim)`} />
        <path d={`M0 0H100V100H0Z ${win}`} fillRule="evenodd" fill={`url(#${id}-pillar)`} />
        {/* rubber afdichting + dunne lichtrand van het glas */}
        <path d={win} fill="none" stroke="#05080b" strokeWidth="14" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        <path d={win} fill="none" stroke="rgba(245,243,241,0.11)" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <span className="ih-texture" />
      <span className="ih-belt" />
      <span className="ih-ambient" />
      <span className="ih-stitch" />
      {variant === "desktop" && (
        <>
          <span className="ih-crease" />
          <span className="ih-seat" />
        </>
      )}
    </div>
  );
}
