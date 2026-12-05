"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Icon from "@/components/ui/Icon";

/*
 * Eigen kiesvenster in de huisstijl voor de desktop-zin (05-12-2026).
 *
 * Waarom: de systeemkeuzelijst (macOS: donkergrijs menu, 96 tijden vanaf 00:00)
 * paste niet bij de hero en vroeg veel scrollen. Dit venster is een knop in de
 * zin die een licht paneel (card, radius 24) opent met een raster.
 *
 * Toegankelijkheid:
 *  · knop: aria-haspopup="dialog", aria-expanded, aria-controls; naam = veld + waarde;
 *  · paneel: role="dialog" met naam; focus gaat naar de gekozen of eerste
 *    kiesbare optie; Escape sluit en zet de focus terug op de knop;
 *  · pijltjestoetsen bewegen door een raster ([data-grid] met data-cols),
 *    uitgeschakelde opties worden overgeslagen;
 *  · klik buiten of Tab uit het paneel sluit het zonder te kiezen.
 */

export type PickerApi = { close: () => void };

export function HeroPicker({
  name,
  label,
  text,
  filled,
  panelClassName = "w-[300px]",
  children,
}: {
  /** Stabiele sleutel voor tests en meting (data-picker). */
  name: string;
  /** Veldnaam voor hulptechnologie ("Datum"). */
  label: string;
  /** Zichtbare tekst in de zin ("morgen", "kies tijd"). */
  text: string;
  filled: boolean;
  panelClassName?: string;
  children: (api: PickerApi) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const triggerId = `${panelId}-trigger`;
  // Via het id (geen ref): `close` wordt tijdens het renderen aan de inhoud gegeven.
  const close = useCallback(() => {
    setOpen(false);
    document.getElementById(triggerId)?.focus();
  }, [triggerId]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel) {
      // Rechts uitlijnen als het paneel anders buiten het venster valt.
      panel.style.left = "0";
      panel.style.right = "auto";
      if (panel.getBoundingClientRect().right > window.innerWidth - 12) {
        panel.style.left = "auto";
        panel.style.right = "0";
      }
      // Valt het paneel onder de rand van het venster en past het erboven wel,
      // dan opent het naar boven (zoals een systeemkeuzelijst). De pagina zelf
      // schuift nooit mee: de prijs-scroll (H-1) blijft het enige automatische
      // scrollmoment.
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const below = panel.getBoundingClientRect();
      const triggerTop = rootRef.current?.getBoundingClientRect().top ?? 0;
      if (below.bottom > vh - 12 && triggerTop - below.height - 12 >= 12) {
        panel.style.top = "auto";
        panel.style.bottom = "100%";
        panel.style.marginTop = "0";
        panel.style.marginBottom = "0.75rem";
      }
      focusInitial(panel);
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    moveInGrid(e);
  };

  return (
    <span
      ref={rootRef}
      className="hz-focus relative inline-block align-baseline"
      onBlur={(e) => {
        if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        id={triggerId}
        type="button"
        data-picker={name}
        className={`hz-blank hz-picker font-display ${filled ? "font-medium" : "hz-blank--empty"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`${label}: ${text}`}
        onClick={() => setOpen((o) => !o)}
      >
        {text}
        <Icon name="chevron-down" size={14} className={`hz-picker-chevron ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          data-picker-panel={name}
          onKeyDown={onPanelKeyDown}
          className={`hz-picker-panel absolute top-full z-40 mt-3 rounded-card border border-line bg-card p-4 font-display text-[15px] font-normal leading-normal text-ink shadow-card outline-none ${panelClassName}`}
        >
          {children({ close })}
        </div>
      )}
    </span>
  );
}

function focusInitial(panel: HTMLElement) {
  const target =
    panel.querySelector<HTMLElement>("[data-grid] [aria-pressed='true']:not(:disabled)") ??
    panel.querySelector<HTMLElement>("[data-grid] button:not(:disabled)") ??
    panel.querySelector<HTMLElement>("button:not(:disabled)") ??
    panel;
  target.focus({ preventScroll: true });
}

/** Pijltjestoetsen binnen een raster; lege cellen en uitgeschakelde opties overslaan. */
function moveInGrid(e: KeyboardEvent<HTMLElement>) {
  const step: Record<string, (cols: number) => number> = {
    ArrowRight: () => 1,
    ArrowLeft: () => -1,
    ArrowDown: (c) => c,
    ArrowUp: (c) => -c,
  };
  const delta = step[e.key];
  const current = e.target as HTMLElement;
  const grid = current.closest<HTMLElement>("[data-grid]");
  if (!delta || !grid) return;
  const cols = Number(grid.dataset.cols) || 1;
  const cells = Array.from(grid.children) as HTMLElement[];
  let i = cells.indexOf(current);
  if (i < 0) return;
  e.preventDefault();
  const d = delta(cols);
  for (i += d; i >= 0 && i < cells.length; i += d) {
    const c = cells[i];
    if (c instanceof HTMLButtonElement && !c.disabled) {
      c.focus();
      return;
    }
  }
}

/** Eén optie in een raster: gekozen = gevuld (accent), uitgeschakeld = gedempt. */
export function PickerOption({
  selected,
  disabled,
  onSelect,
  children,
  className = "",
  ...rest
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
  "data-value"?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
      className={`flex min-h-10 items-center justify-center rounded-field px-2 tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink disabled:cursor-not-allowed disabled:text-stone-subtle ${
        selected ? "bg-accent font-medium text-white" : "text-ink enabled:hover:bg-fog"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
