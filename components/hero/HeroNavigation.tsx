"use client";

import "./hero-nav-story.css";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Icon from "@/components/ui/Icon";
import Monogram from "@/components/ui/Monogram";
import LanguageSwitcher from "@/components/shared/LanguageSwitcher";
import { NAV_ITEMS } from "@/components/sections/nav-items";

/*
 * Laag 08 — navigatie over de immersive hero (alleen de homepage, alleen als
 * HeroVariant = immersive). Transparant over het raam met het originele
 * monogram in Stone Fog; rechts NL/EN, "Menu" en een minimaal menu-icoon.
 * Na het scrollen wordt hij compact en effen Deep Navy (geen glaseffect).
 * Elke bestemming uit de gewone navigatie zit in het menu (NAV_ITEMS, dezelfde
 * lijst als Header.tsx), plus bellen, WhatsApp en "Boek een rit".
 */
export function HeroNavigation() {
  const t = useTranslations("nav");
  const th = useTranslations("hero3");
  const [open, setOpen] = useState(false);
  const [solid, setSolid] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header className="ih-nav" data-solid={solid || open}>
      <div className="ih-nav-bar">
        <Link href="/" className="ih-nav-logo" aria-label={t("naarHome")}>
          <Monogram className="ih-nav-mark" title="" />
        </Link>
        <div className="ih-nav-right">
          <LanguageSwitcher tone="light" />
          <button
            ref={buttonRef}
            type="button"
            className="ih-menu-button"
            aria-expanded={open}
            aria-controls="ih-menu"
            onClick={() => setOpen((o) => !o)}
          >
            <span className="ih-menu-label">{open ? th("menuSluiten") : th("menu")}</span>
            <span className="sr-only">{open ? t("menuDicht") : t("menuOpen")}</span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              {open ? (
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.4" />
              ) : (
                <path d="M4 9h16M4 15h16" stroke="currentColor" strokeWidth="1.4" />
              )}
            </svg>
          </button>
        </div>
      </div>
      {open && (
        <nav ref={panelRef} id="ih-menu" className="ih-menu" aria-label={t("hoofdnav")}>
          <ul className="ih-menu-list">
            {NAV_ITEMS.map((item) => (
              <li key={item.key}>
                <Link href={item.href} className="ih-menu-link" onClick={close}>
                  {t(item.key)}
                </Link>
              </li>
            ))}
          </ul>
          <div className="ih-menu-contact">
            <a href="tel:+31634744522" className="ih-menu-meta">
              <Icon name="phone" size={17} />
              +31 6 34 74 45 22
            </a>
            <a href="https://wa.me/31634744522" target="_blank" rel="noopener" className="ih-menu-meta">
              <Icon name="whatsapp" size={17} />
              {t("whatsappOns")}
            </a>
            <Link href="/boeken" className="ih-menu-book" onClick={close}>
              {t("boekEenRit")}
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
