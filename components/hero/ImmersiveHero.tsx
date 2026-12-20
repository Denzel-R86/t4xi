import "@/components/horizon/horizon.css";
import "@/components/booking-sentence/booking-sentence.css";
import "./hero.css";
import "./hero-nav-story.css";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { HeroExperience } from "./HeroExperience";

/*
 * Immersive Hero 3.0 — "De klant beleeft de reis al voordat de rit is geboekt."
 *
 * Achterbank van een premium EV, ooghoogte van de passagier, blik door het
 * zijraam. Het raam is het canvas, de bestemming het decor, de boekingszin de
 * interface. Gelaagd opgebouwd (lucht → bestemming → lichten → vliegtuig/route
 * → glas → interieur → contrast → zin → navigatie); tekst en bediening staan
 * nooit in een beeld.
 *
 * Achter de flag `HeroVariant` (lib/hero/hero-variant.ts); de klassieke hero
 * blijft de fallback. Server-rendered: H1, zin, CTA en het eerste beeld staan
 * in de HTML; beweging start pas na de kritieke inhoud.
 */
export async function ImmersiveHero({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: "hero3" });
  return <HeroExperience h1={t("h1")} />;
}

/**
 * Overgang na de hero: van het donkere interieur naar licht Stone Fog, als
 * bewust moment. Alleen feitelijke, bestaande diensten (zie de bron per regel
 * in messages/*.json → hero3 en lib/home/editorial-claims.ts).
 */
export async function HeroStory({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: "hero3" });
  const pillars = [1, 2, 3, 4, 5].map((n) => ({ title: t(`p${n}Titel`), text: t(`p${n}Tekst`) }));
  return (
    <section className="ih-story" aria-labelledby="ih-story-title">
      <div className="ih-story-inner">
        <p className="ih-story-kicker">{t("storyLabel")}</p>
        <h2 id="ih-story-title" className="ih-story-title">
          {t("storyKop")}
        </h2>
        <p className="ih-story-text">{t("storyTekst")}</p>
        <ol className="ih-pillars">
          {pillars.map((p, i) => (
            <li key={p.title} className="ih-pillar">
              <span className="ih-pillar-index" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="ih-pillar-title">{p.title}</h3>
              <p className="ih-pillar-text">{p.text}</p>
            </li>
          ))}
        </ol>
        <Link href="/tarieven" className="ih-story-link hz-guide-line">
          {t("storyCta")}
        </Link>
      </div>
    </section>
  );
}
