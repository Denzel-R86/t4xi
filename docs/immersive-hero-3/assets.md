# Immersive Hero 3.0: assets, licenties en productiespecificaties

## In gebruik (deze branch)

| Asset | Gebruik | Bron / licentie | Actie |
|---|---|---|---|
| `public/schiphol-avond.jpg` (2000×1334) | Schiphol, desktopposter | Al in productie sinds 22-07-2026 (commit 6f515e3, landings-CTA). Aangeleverd door de eigenaar; **licentie niet vastgelegd in de repo** | Eigenaar bevestigt herkomst en licentie vóór activatie |
| `public/hero/schiphol-blue-hour-mobile.jpg` (1000×750, 92 KB) | Schiphol, mobiele crop | Afgeleid van het bestand hierboven (ffmpeg `crop=1200:900:580:70,scale=1000:750`) | Zelfde licentie als de bron |
| Interieur, raamstijl, deurpaneel, stoel | Laag 05 | In code getekend (SVG/CSS), eigen werk | Geen |
| Gerenderde scènes (lucht, horizon, bokeh) | Laag 01–02 voor 8 bestemmingen zonder foto | In code getekend (CSS-gradients/SVG), eigen werk | Vervangen door echte platen (zie onder) |
| Vliegtuig, lichten, routelijn | Laag 03–04 | In code getekend (SVG), eigen werk | Geen |

Er zijn geen afbeeldingen van derden gedownload. Higgsfield was niet bruikbaar
(0 credits); voor Unsplash en vergelijkbare bronnen is geen toestemming gegeven.

## Waarom de gerenderde scènes geen eindbeeld zijn

De brief eist "geen eindversie met placeholders of beeld van lage kwaliteit". De
gerenderde scènes zijn een nette, merkconforme fallback (ze laden snel en zijn altijd
leesbaar), maar geen fotografische bestemming. **Vóór activatie in productie zijn
echte platen nodig** voor minimaal de scènes met de meeste aanvragen.

## Specificaties per plaat

- **Desktop:** 3200×2000 (16:10), focuspunt op circa 60 % / 42 % (de linker
  40 % blijft rustig voor de zin). Export AVIF + WebP + JPEG-fallback, gelaagd
  bronbestand bewaren.
- **Mobiel:** aparte crop 1290×968 (4:3), onderwerp gecentreerd, horizon op
  circa 55 %.
- **Budget na Next-optimalisatie:** mobiel ≤ 350 KB, desktop ≤ 600 KB (huidige
  Schiphol: 24 KB / 78 KB AVIF).
- **Kleur:** blauw uur als basis. De tijd-van-de-dagvarianten (dageraad/dag/gouden
  uur/nacht) worden nu met CSS-grading gemaakt. Aparte platen per tijd zijn
  optioneel, maar geven een rijker resultaat.
- **Inhoud:** geen tekst, logo's van derden, herkenbare personen of
  kentekens. Geen ingebakken interieur: de plaat is alleen het uitzicht, het raam
  komt uit code.
- **Video (optioneel):** 6–8 s naadloze loop, 1920×1080, H.264 + AV1/VP9,
  ≤ 1,5 MB, zonder geluid, alleen voor subtiele beweging (lichten, verkeer). Pas
  laden na de kritieke inhoud. De poster blijft de fallback.

## Productieprompts (Higgsfield of vergelijkbaar)

Basisprompt, voor elke bestemming hetzelfde (alleen `[SCÈNE]` verandert):

> Photorealistic view through the rear side window of a premium electric car,
> but render ONLY the exterior scenery, no car interior, no window frame. Eye
> level of a seated rear passenger, 1.2 m height, gently moving along a highway or
> city road. Blue hour, 20 minutes after sunset, deep navy sky (#10171E to
> #28313B) fading to a soft warm horizon. [SCÈNE]. Calm, cinematic, premium,
> understated. Subtle bokeh from distant lights, slight motion blur on the
> nearest foreground only. Left 40 % of the frame quiet and darker (sky or
> soft dark mass) for overlaid typography. No text, no logos, no people in focus,
> no license plates, no neon, no lens flare, no HDR look. 16:10, 3200×2000.

| Scène-id | `[SCÈNE]` |
|---|---|
| `schiphol` | Amsterdam Airport Schiphol apron and control tower in the mid distance, parked aircraft with soft cabin lights, a plane climbing in the far right sky |
| `amsterdam` | Amsterdam canal-side skyline at a distance: gabled houses, a church spire, warm windows reflecting on water |
| `rotterdam` | Rotterdam skyline seen from the A16 approach: Erasmus Bridge silhouette and high-rise towers with lit windows |
| `utrecht` | Utrecht with the Dom tower silhouette above low historic rooftops, warm street lights |
| `den-haag` | The Hague skyline with the modern towers near the central station, government district silhouettes |
| `almere` | Almere city center skyline across the Weerwater lake, modern residential towers, calm water reflections |
| `eindhoven-airport` | Eindhoven Airport terminal at a distance, small regional aircraft on the apron, flat Brabant landscape |
| `rotterdam-airport` | Rotterdam The Hague Airport, compact terminal, small jets on the apron, polder fields in the foreground |
| `neutral` | A Dutch motorway at night through polder landscape, distant city glow on the horizon, sparse lights |

Variaties per tijd van de dag (optioneel, dezelfde compositie):
- **Dageraad:** "early dawn, cool lavender sky warming to soft peach at the horizon, lights still on"
- **Dag:** "overcast bright Dutch daylight, soft diffuse light, muted colors" (geen fel zonlicht: houdt het tekstvlak rustig)
- **Gouden uur:** "low warm sun just above the horizon, long soft shadows, champagne tones (#E5D2AC)"
- **Nacht:** "full night, deep navy sky, crisp city and runway lights"

Na generatie: controleer de horizon (recht), de rust in de linker 40 % en de
herkenbaarheid zonder merkuitingen van derden. Draai daarna de contrastmeting opnieuw
(zie README). Leg licentie en herkomst per plaat in deze tabel vast.

## Interieurplaten (alleen als het SVG-interieur wordt vervangen)

Niet nodig voor de huidige versie. Als het interieur toch fotografisch moet:

> Photorealistic interior of a premium electric SUV, rear seat perspective
> looking at the left rear side window, Tesla Model Y-like minimal design, dark
> grey textile and black glass, the window opening is fully transparent (alpha),
> soft ambient light strip along the door at the belt line, no branding, no
> people. Transparent PNG/AVIF with alpha, 3200×2000, window opening as a clean
> alpha cut-out.
