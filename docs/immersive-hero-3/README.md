# Immersive Hero 3.0

> "De klant beleeft de reis al voordat de rit is geboekt."
> Het autoraam is het canvas, de bestemming het decor, de boekingszin de interface.

Brief van de eigenaar: 20-12-2026. Branch: `feature/immersive-hero-experience-v3`.
Status: **achter een flag, niet actief in productie.**

## Flag en rollback

| `HERO_VARIANT` | Productie (`APP_ENV=production`) | Preview / staging / lokaal |
|---|---|---|
| niet gezet | `classic` | `immersive` |
| `classic` | `classic` | `classic` |
| `immersive` | `immersive` | `immersive` |

- Bron: `lib/hero/hero-variant.ts` (`resolveHeroVariant`), server-side gelezen in
  `app/[locale]/layout.tsx` (header) en `app/[locale]/page.tsx` (hero).
- Productie blijft dus `classic` tot iemand daar bewust `HERO_VARIANT=immersive` zet.
  Dat is een aparte beslissing van de eigenaar.
- **Rollback:** `HERO_VARIANT=classic` in de omgeving zetten en opnieuw deployen,
  of de env-var weghalen (productie valt terug op `classic`). Er is geen datamigratie
  of andere toestand om terug te draaien. De klassieke hero (HorizonSpine +
  SentencePattern) staat ongewijzigd in de code.

## Architectuur

```
components/booking-sentence/useSentenceBooking.ts  ← ÉÉN bron van boekingsstatus
        ├── SentencePattern.tsx (klassiek)           (quote, handoff, funnel, sheets,
        └── components/hero/HeroExperience.tsx        focusherstel, reveal-scroll)

components/hero/
  ImmersiveHero.tsx        server: sectie + HeroStory (merkverhaal, licht vlak)
  HeroExperience.tsx       client: scène, tijd van de dag, beweging, compositie
  HeroBookingSentence.tsx  "Ik reis van … naar …" (desktop combobox, mobiel sheet)
  HeroTripDetails.tsx      datum · tijd · passagiers · bagage (InlineDetails / DetailsSheet)
  HeroPriceButton.tsx      uitkomst + "Bekijk mijn vaste prijs →"
  HeroScene.tsx            laag 01–02: poster (art direction) of gerenderde scène, crossfade
  HeroAtmosphere.tsx       laag 03–04: passerende lichten, vliegtuig; HeroGlass (reflectie)
  HeroRouteAnimation.tsx   SVG-routelijn (1–1,5px), herbruikbaar merkelement
  HeroInterior.tsx         laag 05: raamstijl, deurpaneel, stoel (SVG/CSS, geen foto)
  HeroNavigation.tsx       laag 08: transparante nav, compact + solide na scrollen
  hero-config.ts           raamvormen, gordellijn, motion-tijden
  hero.css / hero-nav-story.css
lib/hero/
  hero-variant.ts          flag
  hero-scenes.ts           HeroSceneConfig + bestemming → scène (alleen gestructureerde data)
  time-of-day.ts           NOAA-zonsopkomst/-ondergang voor Amsterdam, geen externe API
```

Lagen: 01 lucht · 02 skyline/luchthaven · 03 lichten · 04 vliegtuig + route ·
05 interieur + raam · 06 contrast · 07 boekingstypografie · 08 navigatie.
Tekst en bediening zitten nooit in een afbeelding.

### Wat niet veranderd is

Prijsalgoritme, tarieven, minima, luchthaventoeslagen, adresvalidatie, routing,
beschikbaarheid, capaciteit, boekingsflow, betaling, WhatsApp, chauffeurs-/Control-
omgeving, auth, analytics/consent, security headers/CSP, database, env-vars.
De scène is puur presentatie: `lib/hero/immersive-hero.test.ts` borgt dat
`hero-scenes`/`time-of-day` niets uit pricing importeren en dat de quote het
volledige adres krijgt (nooit de korte weergavenaam).

## Gedrag

- **Scènewissel** alleen na een bevestigde bestemmingskeuze, op basis van de
  bestaande gestructureerde locatiedata (IATA-code, plaats). Vrije tekst wisselt niet.
  Crossfade 900 ms; de huidige scène blijft staan tot de nieuwe gedecodeerd is;
  een mislukte laadactie valt terug op de neutrale scène.
- **Tijd van de dag:** zonder gekozen tijd blauw uur. Daarna op basis van de
  gekozen datum/tijd: dageraad (zonsopkomst −50 tot +60 min), dag, gouden uur
  (zonsondergang −75 tot +25 min), nacht. Valt terug op 05–08 / 08–17 / 17–20 / 20–05.
- **Beweging:** de eerste paint toont de poster direct; tekst komt binnen in
  300–450 ms; de sfeer (lichten, vliegtuig) start daarna. Het interieur staat stil.
  Er is geen loader en geen intro, en interactie wordt nooit geblokkeerd.
  `data-motion` = running / paused / static: pauzeknop, buiten beeld
  (IntersectionObserver), verborgen tabblad, Data Saver. `prefers-reduced-motion`
  zet de sfeerlaag uit.
- **Mobiel:** eigen compositie (nav, zin, raamuitsnede, datum + tijd,
  passagiers + bagage, CTA, merkregel), aparte mobiele crop, `svh`-maten zonder
  vaste hoogte, aanraakdoelen ≥ 44 px, bestaande bottom sheets met focusherstel.

## Metingen (lab, 20-12-2026)

Productiebuild (`next build` + `next start`), offline (Sanity/Supabase via de
codefallback). Chromium via CDP, mediaan van 5 runs. **Dit zijn labdata, geen
velddata.** Velddata (CrUX/RUM) bestaan pas na activatie.

| Profiel | Variant | LCP | CLS | INP (benadering, eerste tik) | JS | Totaal |
|---|---|---|---|---|---|---|
| Mobiel 390, 4× CPU, langzame 4G | classic | 1192 ms | 0,000 | 64 ms | 280 KB | 487 KB |
| Mobiel 390, 4× CPU, langzame 4G | immersive | 1316 ms | 0,000 | 96 ms | 280 KB | 492 KB |
| Desktop 1440 | classic | 460 ms | 0,000 | 16 ms | 315 KB | 596 KB |
| Desktop 1440 | immersive | 288 ms | 0,000 | 80 ms | 280 KB | 557 KB |

Herobeeld (eerste poster; alleen deze krijgt preload + `fetchpriority=high`,
per breakpoint precies één kandidaat; andere scènes laden pas bij een keuze):

| Variant | AVIF | WebP | JPEG | Budget |
|---|---|---|---|---|
| Mobiel (crop 1000 px, tot 1200w) | 24 KB | 38 KB | 58 KB | ≤ 350 KB |
| Desktop 1920w | 78 KB | 123 KB | 156 KB | ≤ 600 KB |
| Desktop 3840w (2× scherm) | 91 KB | 152 KB | 180 KB | ≤ 600 KB |

Lighthouse is niet gedraaid: het pakket staat niet lokaal en is niet gedownload.
Voer het uit op de Vercel-preview (mobiel profiel) als controle.

### Contrast (WCAG 2.2 AA)

Gemeten in Chromium op de productiebuild: tekst transparant gemaakt, de achtergrond
onder elk tekstvak gesampled, worst case = 95e percentiel van de luminantie.
2 viewports (390, 1440) × 3 scènes (Schiphol-foto, Rotterdam Airport en Utrecht
gerenderd) × 5 tijden × 6 tekstdoelen = 180 metingen: **0 onder de eis**.
De zin (≥ 36 px) is getoetst op 3:1, de overige tekst op 4,5:1. Laagste waarden:
locatienaam (champagne) 3,63:1, details 7,09:1, eyebrow/H1 9,57:1.

## Tests

- `lib/hero/immersive-hero.test.ts` (unit): flag, scènekoppeling, korte
  weergavenaam vs. volledig adres, zon/tijdvensters, geen pricing-import,
  copy-guard (geen verboden claims, cijfers, reviews, garanties, "volledig
  elektrische vloot").
- `tests/behavior/immersive-hero.spec.ts` (Playwright, server met
  `HERO_VARIANT=immersive`): H1 + nav, volledige rit met prijs en handoff,
  scènewissel, kiesvensters zonder paginasprong + focusherstel, pauze/reduced
  motion, Engels, mobiel (geen horizontale scroll, CTA in eerste scherm,
  sheets + focusherstel, aanraakdoelen). Projecten: chromium 1440, chromium 390,
  webkit iPhone 13.
- Bestaande gedrags- en visuele suites testen expliciet `HERO_VARIANT=classic`.

## Bekende open punten

Zie het PR-rapport. Kort: bestemmingsfoto's ontbreken nog (alleen Schiphol heeft
een foto, de rest is gerenderd); mock-up 03 ontbrak bij de brief; de licentie van
`public/schiphol-avond.jpg` moet de eigenaar bevestigen; Lighthouse en echte
toestellen (iOS/Android, Firefox, Edge) zijn niet getest.
