"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { SENTENCE_PASSENGERS } from "@/lib/hero/sentence-reveal";
import {
  addMonths,
  dateSelectable,
  HERO_DATE_DAYS,
  hourSelectable,
  isoAddDays,
  monthGrid,
  monthOf,
  quartersOf,
} from "@/lib/hero/hero-pickers";
import { isFutureAmsterdamDeparture, todayISO } from "./sentence-env";
import { HeroPicker, PickerOption } from "./HeroPicker";
import { HERO_LUGGAGE, type RideDetails } from "./DetailsSheet";

/*
 * De tweede zinregel op desktop (≥ 768px): "op … om …  met … en … ."
 * Sinds 05-12-2026 met eigen kiesvensters in de huisstijl (HeroPicker) in
 * plaats van systeemkeuzelijsten. Waarden blijven exact hetzelfde formaat
 * (YYYY-MM-DD, HH:MM, aantal, bagagecategorie), dus prijsaanvraag en
 * overdracht naar /boeken veranderen niet. Onder 768px: DetailsTrigger + sheet.
 *
 * Opmaak: de zin breekt alleen tussen "op … om …" en "met … en …", nooit
 * midden in een paar of vóór de punt.
 */

/** Geen externe bron: alleen het onderscheid server/client (hydratieveilig). */
const noopSubscribe = () => () => {};

export function InlineDetails({
  details,
  onChange,
  layout = "sentence",
}: {
  details: RideDetails;
  onChange: (patch: Partial<RideDetails>) => void;
  /**
   * "sentence" (standaard): "op … om … met … en …." — de klassieke hero.
   * "row": alleen de vier kiezers naast elkaar, zonder verbindingswoorden
   * (Immersive Hero 3.0). Zelfde kiesvensters, zelfde waarden.
   */
  layout?: "sentence" | "row";
}) {
  const row = layout === "row";
  // Rij: elke kiezer staat los, dus met hoofdletter ("Kies datum", "Morgen").
  const cap = (text: string) => (row && text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
  const t = useTranslations("zin");
  const format = useFormatter();
  // "Vandaag" hangt af van de klok: pas in de browser bepalen, zodat de server
  // (andere klok/tijdzone) geen afwijkende HTML rendert (React #418).
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const today = mounted ? todayISO() : "";
  const tomorrow = today ? isoAddDays(today, 1) : "";

  const longDate = (iso: string) =>
    format.dateTime(new Date(`${iso}T00:00:00Z`), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const dateText = !details.date
    ? t("kiesDatum")
    : details.date === today
      ? t("vandaag")
      : details.date === tomorrow
        ? t("morgen")
        : format.dateTime(new Date(`${details.date}T00:00:00Z`), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  // Vandaag: verstreken tijden zijn niet kiesbaar (zelfde toets als de zin en de server).
  const timeSelectable = (hhmm: string) =>
    !details.date || details.date !== today || isFutureAmsterdamDeparture(details.date, hhmm);
  const luggageKey = HERO_LUGGAGE.find((l) => l.value === details.luggage)?.labelKey;

  return (
    <div
      className={
        row
          ? "ih-details"
          : "hz-sentence-text mt-2 font-display text-[clamp(15px,1.7vw,20px)] font-light leading-[1.6] text-ink/75 max-md:hidden"
      }
    >
      <span className={row ? "ih-details-pair" : "whitespace-nowrap"}>
        {!row && <>{t("op")}{" "}</>}
        <HeroPicker name="date" label={t("ariaDatum")} text={cap(dateText)} filled={Boolean(details.date)} panelClassName="w-[320px]">
          {({ close }) => (
            <DatePanel
              value={details.date}
              today={today}
              tomorrow={tomorrow}
              longDate={longDate}
              onPick={(date) => {
                onChange({ date });
                close();
              }}
            />
          )}
        </HeroPicker>{" "}
        {!row && <>{t("om")}{" "}</>}
        <HeroPicker name="time" label={t("ariaTijd")} text={cap(details.time || t("kiesTijd"))} filled={Boolean(details.time)} panelClassName="w-[312px]">
          {({ close }) => (
            <TimePanel
              value={details.time}
              selectable={timeSelectable}
              showPastNote={Boolean(today) && details.date === today}
              onPick={(time) => {
                onChange({ time });
                close();
              }}
            />
          )}
        </HeroPicker>
      </span>{" "}
      <span className={row ? "ih-details-pair" : "whitespace-nowrap"}>
        {!row && <>{t("met")}{" "}</>}
        <HeroPicker
          name="passengers"
          label={t("ariaPassagiers")}
          text={t("passagiersAantal", { count: details.passengers })}
          filled
          panelClassName="w-[220px]"
        >
          {({ close }) => (
            <div data-grid data-cols="1" className="grid gap-1">
              {SENTENCE_PASSENGERS.map((n) => (
                <PickerOption
                  key={n}
                  data-value={String(n)}
                  selected={details.passengers === n}
                  className="justify-start px-3"
                  onSelect={() => {
                    onChange({ passengers: n });
                    close();
                  }}
                >
                  {t("passagiersAantal", { count: n })}
                </PickerOption>
              ))}
            </div>
          )}
        </HeroPicker>{" "}
        {!row && <>{t("en")}{" "}</>}
        <HeroPicker
          name="luggage"
          label={t("ariaBagage")}
          text={cap(luggageKey ? t(luggageKey) : t("kiesBagage"))}
          filled={Boolean(luggageKey)}
          panelClassName="w-[240px]"
        >
          {({ close }) => (
            <div data-grid data-cols="1" className="grid gap-1">
              {HERO_LUGGAGE.map((l) => (
                <PickerOption
                  key={l.value}
                  data-value={l.value}
                  selected={details.luggage === l.value}
                  className="justify-start px-3"
                  onSelect={() => {
                    onChange({ luggage: l.value });
                    close();
                  }}
                >
                  {t(l.labelKey)}
                </PickerOption>
              ))}
            </div>
          )}
        </HeroPicker>
        {!row && "."}
      </span>
    </div>
  );
}

function DatePanel({
  value,
  today,
  tomorrow,
  longDate,
  onPick,
}: {
  value: string;
  today: string;
  tomorrow: string;
  longDate: (iso: string) => string;
  onPick: (iso: string) => void;
}) {
  const t = useTranslations("zin");
  const format = useFormatter();
  const firstMonth = monthOf(today);
  const lastMonth = monthOf(isoAddDays(today, HERO_DATE_DAYS - 1));
  const [month, setMonth] = useState(() => (value && value >= today ? monthOf(value) : firstMonth));
  const cells = monthGrid(month);
  // Weekdagkoppen ma … zo uit Intl (taal volgt de site), gemeten op een bekende maandag.
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    format.dateTime(new Date(Date.UTC(2026, 10, 2 + i)), { weekday: "short", timeZone: "UTC" })
  );
  const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        {[
          { iso: today, label: t("vandaag") },
          { iso: tomorrow, label: t("morgen") },
        ].map((q) => (
          <PickerOption
            key={q.iso}
            data-value={q.iso}
            selected={value === q.iso}
            onSelect={() => onPick(q.iso)}
            className="border border-line"
          >
            <span className="inline-block first-letter:uppercase">{q.label}</span>
          </PickerOption>
        ))}
      </div>
      <div className="mb-2 flex items-center justify-between">
        <MonthButton dir={-1} disabled={month <= firstMonth} label={t("pickerVorigeMaand")} onClick={() => setMonth(addMonths(month, -1))} />
        <span className="font-medium first-letter:uppercase" aria-live="polite">
          {monthLabel}
        </span>
        <MonthButton dir={1} disabled={month >= lastMonth} label={t("pickerVolgendeMaand")} onClick={() => setMonth(addMonths(month, 1))} />
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-stone-text" aria-hidden>
        {weekdays.map((w) => (
          <span key={w} className="py-1">{w}</span>
        ))}
      </div>
      <div data-grid data-cols="7" className="grid grid-cols-7 gap-0.5">
        {cells.map((iso, i) =>
          iso ? (
            <PickerOption
              key={iso}
              data-value={iso}
              aria-label={longDate(iso)}
              selected={value === iso}
              disabled={!dateSelectable(iso, today)}
              onSelect={() => onPick(iso)}
              className={`min-h-9 px-0 text-sm ${iso === today && value !== iso ? "underline decoration-1 underline-offset-4" : ""}`}
            >
              {Number(iso.slice(8))}
            </PickerOption>
          ) : (
            <span key={`leeg-${i}`} aria-hidden />
          )
        )}
      </div>
    </div>
  );
}

function MonthButton({ dir, disabled, label, onClick }: { dir: 1 | -1; disabled: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-full text-ink transition-colors enabled:hover:bg-fog disabled:text-stone-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
    >
      <span aria-hidden className="text-lg leading-none">{dir < 0 ? "‹" : "›"}</span>
    </button>
  );
}

function TimePanel({
  value,
  selectable,
  showPastNote,
  onPick,
}: {
  value: string;
  selectable: (hhmm: string) => boolean;
  showPastNote: boolean;
  onPick: (hhmm: string) => void;
}) {
  const t = useTranslations("zin");
  const [hour, setHour] = useState<number | null>(() => (value ? Number(value.slice(0, 2)) : null));
  const quartersRef = useRef<HTMLDivElement>(null);
  const movedByClick = useRef(false);
  // Na het kiezen van een uur gaat de focus naar het eerste kiesbare kwartier.
  useEffect(() => {
    if (!movedByClick.current) return;
    movedByClick.current = false;
    quartersRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [hour]);

  return (
    <div>
      <p className="mb-2 text-xs uppercase tracking-[0.14em] text-stone-text">{t("pickerUur")}</p>
      <div data-grid data-cols="6" className="grid grid-cols-6 gap-1">
        {Array.from({ length: 24 }, (_, h) => {
          const hh = String(h).padStart(2, "0");
          return (
            <PickerOption
              key={h}
              data-value={hh}
              aria-label={t("pickerUurLabel", { hour: hh })}
              selected={hour === h}
              disabled={!hourSelectable(h, selectable)}
              onSelect={() => {
                movedByClick.current = true;
                setHour(h);
              }}
              className="min-h-9 text-sm"
            >
              {hh}
            </PickerOption>
          );
        })}
      </div>
      <p className="mb-2 mt-4 text-xs uppercase tracking-[0.14em] text-stone-text">{t("pickerMinuten")}</p>
      {hour === null ? (
        <p className="text-sm text-stone-text">{t("pickerKiesUur")}</p>
      ) : (
        <div ref={quartersRef} data-grid data-cols="4" className="grid grid-cols-4 gap-1">
          {quartersOf(hour).map((hhmm) => (
            <PickerOption key={hhmm} data-value={hhmm} selected={value === hhmm} disabled={!selectable(hhmm)} onSelect={() => onPick(hhmm)} className="min-h-10 text-sm">
              {hhmm}
            </PickerOption>
          ))}
        </div>
      )}
      {showPastNote && <p className="mt-3 text-xs leading-snug text-stone-text">{t("pickerVerleden")}</p>}
    </div>
  );
}
