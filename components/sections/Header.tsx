"use client";

import { Link, usePathname } from "@/i18n/navigation";
import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";
import Monogram from "@/components/ui/Monogram";
import LanguageSwitcher from "@/components/shared/LanguageSwitcher";
import { useTranslations } from "next-intl";
import { NAV_ITEMS as nav } from "./nav-items";
import { HeroNavigation } from "@/components/hero/HeroNavigation";

/**
 * `immersiveHome`: de homepage toont de immersive hero (HeroVariant, server-side
 * bepaald in de layout). Dan neemt op "/" de transparante hero-navigatie het
 * over; op alle andere pagina's blijft deze header ongewijzigd.
 */
export default function Header({ immersiveHome = false }: { immersiveHome?: boolean }) {
  const pathname = usePathname();
  if (immersiveHome && pathname === "/") return <HeroNavigation />;
  return <ClassicHeader pathname={pathname} />;
}

function ClassicHeader({ pathname }: { pathname: string }) {
  const t = useTranslations("nav");
  const [open, setOpen] = useState(false);

  // Actieve pagina markeren. Puur-hash links naar de homepage (bijv. /#vloot)
  // krijgen bewust GEEN actieve staat: er is geen "Home"-item, dus dat zou op de
  // homepage het verkeerde item oplichten. usePathname is locale-agnostisch.
  const isActive = (href: string) => {
    const path = href.split("#")[0];
    return path !== "/" && pathname === path;
  };

  // Escape sluit het mobiele menu
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-fog/95 shadow-nav backdrop-blur-lg">
      <div className="mx-auto flex h-16 max-w-site items-center gap-4 px-4 md:px-6 lg:h-[68px]">
        <Link
          href="/"
          className="group flex items-center text-ink"
          aria-label={t("naarHome")}
        >
          <span className="inline-block transition-transform duration-300 ease-out group-hover:-rotate-3 group-hover:scale-110 group-focus-visible:-rotate-3 group-focus-visible:scale-110">
            <Monogram className="h-10 w-auto lg:h-11" title="" />
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex lg:pl-6" aria-label={t("hoofdnav")}>
          {nav.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              aria-current={isActive(item.href) ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                isActive(item.href)
                  ? "bg-ink/[0.06] font-medium text-ink"
                  : "text-secondary hover:bg-ink/5 hover:text-ink"
              }`}
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2.5">
          <LanguageSwitcher className="hidden lg:flex" />
          <a
            href="tel:+31634744522"
            className="hidden items-center gap-1.5 text-sm text-secondary transition-colors hover:text-ink lg:flex"
            aria-label={t("bel")}
          >
            <Icon name="phone" size={17} />
            <span className="hidden xl:inline">+31 6 34 74 45 22</span>
          </a>
          <a
            href="https://wa.me/31634744522"
            target="_blank"
            rel="noopener"
            aria-label={t("whatsapp")}
            className="hidden h-9 w-9 items-center justify-center rounded-full bg-whatsapp/10 text-whatsapp transition-transform hover:scale-110 hover:bg-whatsapp/20 lg:flex"
          >
            <Icon name="whatsapp" size={18} />
          </a>
          <Link
            href="/boeken"
            className="hidden min-h-9 items-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium tracking-wide text-white shadow-cta transition-colors hover:bg-accent-hover lg:inline-flex"
          >
            <Icon name="calendar-check" size={15} />
            {t("boekEenRit")}
          </Link>

          <button
            type="button"
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink hover:bg-ink/5 lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen(!open)}
          >
            <span className="sr-only">{open ? t("menuDicht") : t("menuOpen")}</span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              {open ? (
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.5" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.5" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <nav
          id="mobile-nav"
          className="border-t border-line bg-card px-4 py-3 shadow-card lg:hidden"
          aria-label={t("mobieleNav")}
        >
          <ul className="flex flex-col gap-0.5">
            {nav.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={isActive(item.href) ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-md px-3 py-3 transition-colors ${
                    isActive(item.href)
                      ? "bg-fog font-medium text-ink"
                      : "text-secondary hover:bg-fog hover:text-ink"
                  }`}
                  onClick={() => setOpen(false)}
                >
                  <Icon name={item.icon} size={18} className="text-stone" />
                  {t(item.key)}
                </Link>
              </li>
            ))}
            <li aria-hidden="true" className="my-2 h-px bg-line" />
            <li className="px-3 py-2">
              <LanguageSwitcher onSwitched={() => setOpen(false)} />
            </li>
            <li>
              <a
                href="tel:+31634744522"
                className="flex items-center gap-3 rounded-md px-3 py-3 text-sm text-secondary hover:bg-fog hover:text-ink"
              >
                <Icon name="phone" size={18} className="text-stone" />
                +31 6 34 74 45 22
              </a>
            </li>
            <li>
              <a
                href="https://wa.me/31634744522"
                target="_blank"
                rel="noopener"
                className="flex items-center gap-3 rounded-md px-3 py-3 text-sm text-whatsapp hover:bg-fog"
              >
                <Icon name="whatsapp" size={18} />
                {t("whatsappOns")}
              </a>
            </li>
            <li className="py-3">
              <Link
                href="/boeken"
                className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-6 text-sm font-medium text-white shadow-cta"
                onClick={() => setOpen(false)}
              >
                <Icon name="calendar-check" size={16} />
                {t("boekEenRit")}
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
