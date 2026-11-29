# BLE Body Scale för Homey Pro

Lyssnar passivt efter Bluetooth-sändningar från personvågar. Ingen parkoppling med vågen.

## Vågar
- **Xiaomi Mi Scale** – modellen känns igen automatiskt:
  - Xiaomi Mi Body Composition Scale 1 och 2 (XMTZC02HM, XMTZC05HM) – vikt + impedans,
    full kroppssammansättning.
  - Xiaomi Mi Smart Scale 1 och 2 (XMTZC01HM, XMTZC04HM) – vikt; kroppsfett uppskattas från BMI.
- **Generisk Bluetooth-våg (beta)** – för andra vågar som sänder vikten öppet (t.ex. många
  billiga vågar i QN/Yolanda-familjen). Guiden *lär sig* var vågen lägger vikten: ställ dig på
  vågen, skriv in vikten som displayen visar, väg dig sedan igen med något i handen och skriv
  in den nya vikten. Kroppsfett uppskattas från BMI, ålder och kön (Deurenberg, ±4–5 %-enheter).
  Fungerar inte för vågar som kräver en app-uppkoppling (t.ex. Beurer, Omron) eller som
  krypterar (Xiaomi S400).

**Lägga till en ny känd modell:** skriv en modul i `lib/scales/` (`{ id, name, hasImpedance,
matches(ad), parse(ad) }`, se `xiaomi_weight.js`), lägg den i `MODELS` i `lib/scales/index.js`
och lägg till tester i `test/scales.test.js`. Fler Xiaomi-modeller hör till drivrutinen
"Xiaomi Mi Scale"; ett annat märke bör få en egen drivrutin med märkets namn.

## Installera
```
npm install -g homey
homey login
homey app validate --level debug
homey app run --remote     # testkörning på Homey med live-logg
homey app install          # permanent installation
npm test                   # enhetstester (node:test)
```

## Kom igång
1. **Lägg till vågen (en gång):** Lägg till enhet → BLE Body Scale → Xiaomi Mi Scale.
   Tryck **Sök** och ställ dig på vågen. Annan våg? Välj Generisk Bluetooth-våg (se ovan).
2. **Väg dig**, och **lägg sedan till dig själv:** Lägg till enhet → BLE Body Scale → Person.
   Fyll i namn, längd, födelsedatum, kön och aktivitetsnivå. Under *Vilken vägning är din?* visas
   de senaste okända vägningarna – välj din (eller ställ dig på vågen medan guiden är öppen så
   dyker den upp). Ingen vägning? Ange ungefärlig vikt.
3. Klart – nästa vägning känns igen automatiskt.

## Hur appen vet vem som vägde sig
- Varje vägning går till den person vars **senaste vikt ligger närmast**, om skillnaden är högst
  4 % (minst 3 kg) och personen är **tydligt närmast** (nästa ligger minst 1,5 kg längre bort).
  Igenkänningen följer med när vikten ändras – inga intervall att ställa in.
- Väger två personer nästan lika används **impedansen** som extra ledtråd: skiljer den sig
  tydligt (minst 50 Ω mellan personerna, högst 60 Ω från den egna) väljs rätt person ändå.
- Är det fortfarande oklart (två som väger och mäter nästan lika, en gäst) sparas vägningen som **okänd**:
  - en **notis** i Homeys tidslinje,
  - knappen **Det var jag** syns på personernas enhetsruta (bara så länge något är okänt),
  - eller tilldela i appinställningarna → Okända vägningar, eller med flowkortet.
- Upprepningar av samma vägning (samma vikt inom 10 minuter) slås ihop till en.

## Värden på enheten (loggas i Insights, kan användas som tokens i alla flows)
**Alltid (11):** vikt, ändring sedan förra, snitt 7 dagar, trend (kg/vecka, 14 dagar), dagar sedan
vägning, BMI, FFMI, kroppsfett, muskelmassa, dagligt energibehov, senaste vägning.

**När ett mål är satt:** målvikt + kvar till mål, mål kroppsfett + fett kvar till mål.

**Avancerat (tillval i enhetens inställningar):** vätska, benmassa, protein, visceralt fett,
basalmetabolism, metabolisk ålder, impedans. Grova uppskattningar – finns alltid som tokens i
"Ny vägning" även när de är dolda. (Insights-historik för ett värde försvinner när det döljs.)

- **Dagligt energibehov** = basalmetabolism × aktivitetsfaktor (1,2–1,9).
- **FFMI** = fettfri massa / längd², normaliserat till 1,80 m. Bättre än BMI för den som tränar
  (BMI skiljer inte på fett och muskler).

## Backup och import
Appinställningar (Mer → Appar → BLE Body Scale → Konfigurera app):
- **Backup:** visa historiken som JSON (full backup) eller CSV, kopiera eller ladda ner.
- **Import:** välj fil eller klistra in. Stöder appens egen backup (JSON/CSV), Zepp Life
  (`BODY*.csv` i Zepp Lifes dataexport),
  Mi Fitness-export och enkla CSV-filer med datum- och viktkolumn (, eller ;).
  Läge "slå ihop" hoppar över dubbletter, "ersätt" skriver över hela historiken.
- Flowåtgärden **Exportera vägningshistorik** ger historiken som token, t.ex. för automatisk
  backup via mejl eller webhook.

## Språk
Engelska är grundspråk, svenska finns för allt. Homey visar det språk Homey är inställd på.

## Flows
Triggers (per person om inget annat anges):
- **Ny vägning** – alla värden ovan som tokens + person och "impedans uppmätt".
- **Vikten ändrades sedan förra vägningen** – ändring kg/%, föregående vikt, dagar sedan.
- **Vikten passerade [X] kg [nedåt/uppåt]**.
- **Ny [lägsta/högsta] vikt för de senaste [7/30/90/365 dagarna]**.
- **Vikttrenden bytte riktning** (nedåt / stabil / uppåt; stabil = under ±0,1 kg/v).
- **Målvikten nåddes** / **Målet för kroppsfett nåddes** (en gång per mål).
- **Ingen vägning på [X] dagar** (kontrolleras varje timme).
- **Vägning som inte matchade någon person** (app-nivå).
- **Vågen har inte hörts på [X] dagar** (app-nivå – troligen slut på batteri).

Villkor: **Har (inte) vägt sig idag**, **Har (inte) vägt sig de senaste [X] timmarna**,
**Vikttrenden är (inte) [nedåtgående/stabil/uppåtgående]**.

Åtgärder: **Sätt målvikt**, **Sätt mål för kroppsfett**, **Hämta viktstatistik**
(7/30/90/365 dagar → antal, medel, min, max, ändring, senaste), **Exportera vägningshistorik**
(JSON/CSV), **Ta bort senaste vägningen**.

## Dashboard-widget
**Viktkurva**: välj person och period (30/90/365 dagar). Visar vikt, ändring, trend,
7-dagarssnitt, kvar till mål, fett % och en kurva med mållinje. Uppdateras direkt vid vägning.

## Bra att veta
- Kroppsvärdena är uppskattningar med Xiaomis formler (samma som openScale/bodymiscale),
  så de kan avvika något från Zepp Life.
- Utan impedans (strumpor, klev av för tidigt) uppdateras bara vikt, BMI, BMR, energibehov
  och visceralt fett; kroppsvärdena i tokens blir 0.
- För personer under 18 år visas inga kroppssammansättningsvärden (Xiaomis formler gäller vuxna).
- Historiken (upp till 1500 vägningar) sparas per person i appen.
- Appen skannar BLE kontinuerligt (8 s skanning, 1 s paus). I appinställningarna kan pausen
  ökas till 3 eller 5 s (lämnar Bluetooth friare för andra appar), och man kan välja en valfri
  nattpaus (från–till). Nattpausen är av som standard – vägningar under pausen registreras inte.
- **Skanning på/av (valfritt):** våg-enheten har en på/av-knapp för Bluetooth-skanningen, på som
  standard. Med Homeys vanliga flowkort kan den styras av t.ex. ett rum:
  *När Badrum blir aktivt → Slå på Vågen*, *När Badrum har varit inaktivt i 10 min → Stäng av Vågen*.
  Medan den är av registreras inga vägningar, och tiden räknas inte in i "Vågen har inte hörts".

## Tack
Personikonerna kommer från [Health Icons](https://healthicons.org) (CC0 1.0), se `drivers/person/assets/icons/LICENSES.md`.

## Licens
MIT – se [LICENSE](LICENSE). Personikonerna har egen licens (CC0), se `drivers/person/assets/icons/LICENSES.md`.
