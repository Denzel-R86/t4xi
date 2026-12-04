# Klantreis — ophalen op de luchthaven

**Laatst bijgewerkt:** 4 december 2026 (vluchtcontrole door de chauffeur)

Deze reis beschrijft wat het systeem en de operatie **kunnen waarmaken**. Waar een
stap afhangt van een onbevestigd gegeven, staat dat erbij.

---

## De reis

```mermaid
flowchart TD
    A[Klant boekt met vluchtnummer] --> B[Chauffeur controleert vluchtstatus vóór de ophaalrit]
    B --> C[Passagier landt]
    C --> D[60 minuten inbegrepen tijd start]
    D --> E[Passagier haalt bagage op]
    E --> F[Passagier meldt zich via WhatsApp]
    F --> G[Ophaallocatie wordt bevestigd]
    G --> H[Chauffeur rijdt voor]
    H --> I[Instappen]
    I --> J[Rit naar bestemming]
```

---

## Waarom niet "chauffeur staat te wachten"

De voor de hand liggende reis zou zijn:

> landing → chauffeur staat klaar → passagier stapt in

Die reis is **niet gemodelleerd**, om één reden: het is onbevestigd of een vooraf
geboekte taxi op de aangewezen locatie mág wachten. Zolang dat niet schriftelijk
vaststaat, kan het systeem er geen belofte omheen bouwen.

De gemodelleerde reis werkt in beide gevallen. Mag de chauffeur wachten, dan staat
hij er al wanneer de passagier zich meldt. Mag het niet, dan wacht hij elders en
rijdt hij voor na het bericht. **De klant merkt hetzelfde; de kosten verschillen.**

Zie `docs/risk/airport-risk-register.md`, risico A2.

---

## Wie doet wat

| Stap | Systeem | Mens |
|---|---|---|
| Boeking | Vluchtnummer verplicht, richting afgeleid als `arrival` | — |
| Vluchtcontrole | Vluchtnummer verplicht; vluchtkaart controleert het nummer bij boeken | Chauffeur controleert de vluchtstatus vóór de ophaalrit (zie hieronder) |
| Landing | — | Dispatch stelt vast op basis van vluchtinformatie |
| Inbegrepen tijd | Beleid vastgelegd in de voorwaarden | Dispatch bewaakt overschrijding |
| Bagage | — | Passagier |
| Melden | — | Passagier, via WhatsApp of telefoon |
| Locatie bevestigen | — | Chauffeur of dispatch |
| Voorrijden | — | Chauffeur |
| Instappen | — | — |
| Rit | Prijs stond vooraf vast | Chauffeur |

Er is **geen automatische vluchtbewaking**. De Schiphol-koppeling werkt alleen
als eenmalige controle van het vluchtnummer tijdens het boeken. De pollende monitor
in de code is nooit ingepland: op productie ontbreken pg_cron en pg_net, en er is
op 4 december 2026 nog geen enkele monitorronde gedraaid. Automatische bewaking
blijft een toekomstige verbetering; tot die er aantoonbaar is, claimen we hem niet.

### Werkwijze: vluchtcontrole door de chauffeur (besluit eigenaar 4 december 2026)

De chauffeur die de rit rijdt, controleert na de boeking zelf de vluchtstatus. Dat
is onderdeel van de dienst en mag zo naar de klant worden gecommuniceerd.

| Moment | Wat de chauffeur doet |
|---|---|
| Bij het inplannen van de rit | Vluchtnummer, datum en geplande landingstijd naast elkaar leggen. Klopt het nummer niet, dan de klant vóór de ritdag benaderen |
| Vóór vertrek naar de luchthaven | Actuele vluchtstatus opzoeken (luchthaven- of maatschappijsite) en het ophaalmoment daarop afstemmen |
| Bij vertraging | Ophaalmoment laten meeschuiven; de klant hoeft niets te doen. De inbegrepen wachttijd loopt vanaf de werkelijke landing |
| Bij vervroeging of annulering | Klant actief benaderen met het werkelijke ophaalmoment, of de annuleringsregel toepassen |

Naar de klant formuleren we het als: *"Uw chauffeur controleert vóór de ophaalrit de
actuele vluchtstatus en stemt het ophaalmoment daarop af."* Nooit *"wij volgen uw
vlucht"*, *"automatisch"*, *"continu"* of *"realtime"*. Dat bewaakt
`lib/commercial-claims.test.ts`.

---

## Wat de klant ziet

| Moment | Wat de klant krijgt |
|---|---|
| Bij boeken | Vaste prijs, inclusief Airport Arrival Service; wat daarin zit |
| Bevestiging | Rit, datum, tijd, vluchtnummer, prijs |
| Ná landing | Bericht met chauffeur, voertuig, telefoonnummer en de exacte ophaallocatie |

De ophaallocatie komt bewust pas ná de landing. Zie ADR-011.

---

## Waar het misgaat

| Situatie | Wat er gebeurt |
|---|---|
| Vlucht vertraagd | Ophaalmoment schuift mee; klant hoeft niets te doen. De 60 minuten lopen vanaf de *werkelijke* landing |
| Vlucht vervroegd | Chauffeur kan niet altijd vervroegen. Communiceer actief het werkelijke ophaalmoment |
| Klant meldt zich niet | Bij 45 minuten contact opnemen — vóór de inbegrepen tijd volloopt |
| Boven 60 minuten | Meerkosten bespreken vóórdat ze ontstaan, niet achteraf factureren |
| Vlucht geannuleerd | Klant mag kosteloos annuleren, mits gemeld vóór het geplande ophaalmoment |
| Geen of onjuist vluchtnummer | Vlucht kan niet gecontroleerd worden; het oorspronkelijk afgesproken ophaalmoment geldt |

Het contactmoment bij 45 minuten is bewust gekozen: dat is het laatste moment
waarop nog iets af te spreken valt in plaats van achteraf te verrekenen.
