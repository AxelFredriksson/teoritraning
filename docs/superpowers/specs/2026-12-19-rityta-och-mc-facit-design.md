# Ritytan och flervalsfacit – design

Datum: 2026-12-19. Två oberoende delar; ordning: A (ritytan) först, sedan B (facit).

---

## A. Ritytan: snabbare penna och sudd, större ruta

### Varför
Axel skriver svar för hand på iPad med Pencil. Han upplever att:
1. pennan fortfarande laggar,
2. både penna och sudd blir trögare ju mer som står i rutan,
3. rutan är för liten (fast 420 px) för en hel uträkning.

Han vill att det ska kännas som insamlingsappen i `handwriting-ml` (`collect/static/index.html`), och föredrar dess utseende på bläcket.

### Orsaker i dagens kod (`src/handwriting/Canvas.tsx`, `ink.ts`)
- Varje `pointermove` rensar hela canvasen, ritar om hela bakgrundsbitmappen (`drawImage`, full DPR-storlek) och räknar om perfect-freehand-konturen för hela det aktiva strecket. Kostnaden växer med ytans storlek och streckets längd, och `drawNow` gör detta per event i stället för högst en gång per bildruta.
- Varje sudd-rörelse kör `erase` över alla punkter i alla streck och sedan `renderBase`, som räknar om och fyller konturen för *alla* streck → O(allt bläck) per rörelse.
- Varje pennlyft kör `renderBase` → ett hack som växer med mängden bläck.

### Mål
- Bläcket ligger direkt under pennspetsen; inget hack vid pennlyft.
- Kostnaden per pennrörelse är oberoende av hur mycket som redan står i rutan.
- Suddets kostnad per rörelse beror bara på bläcket nära suddet, inte på allt bläck.
- Rutan fyller skärmen nedåt (se Storlek).

### Icke-mål
- Ingen ändring av bildexporten till AI-rättningen (`exportImage.ts`) utöver att den fortsatt får en vit bakgrund under bläcket.
- Inga nya verktyg (färger, tjocklekar, zoom, scroll i rutan).
- Ingen rityta i smal vy (<600 px), som i dag.

### Anti-mål (misslyckat även om det "fungerar")
- Att palm rejection, blockering av iPadOS-gester (markering/lupp/Scribble), Ångra, Rensa eller "Hitta mitt fel" (export efter att kortet besvarats och ytan dolts) slutar fungera.
- Att en större ruta gör det trögare igen.

### Tillvägagångssätt (valt: B)
- **A. Behåll perfect-freehand-utseendet**: rita strecket inkrementellt medan man skriver, byt till perfect-freehand-konturen vid pennlyft och cacha varje färdigt streck. Nackdel: strecket kan "hoppa" lite vid lyft.
- **B. Gör som handwriting-ml (valt av Axel)**: tryckkänsliga linjer ritade som kvadratiska kurvbitar, inkrementellt, högst en gång per skärmuppdatering. Samma utseende under och efter strecket, enklast och snabbast. Axel föredrar det utseendet.

### Design
**Rendering (som handwriting-ml):**
- Bläckcanvas med `getContext('2d', { desynchronized: true })` (lägre latens där det stöds; ofarligt annars).
- Ett streck lagras som punkter `{x, y, p}` i CSS-pixlar. Det ritas som kurvbitar: när punkt *k* kommer ritas biten från mitten av (k−2, k−1) till mitten av (k−1, k) med punkt k−1 som kontrollpunkt; en prick för första punkten och en rak svans till slutpunkten vid lyft. Linjebredd per bit = `BAS × (0.4 + 0.6·p)`, runda ändar. Tryck från Pencil; 0.5 för finger/mus.
- Under pågående streck ritas bara de nya bitarna (`drawnUpTo`), schemalagt med `requestAnimationFrame` högst en gång per bildruta. Ingen rensning, ingen omritning av övrigt bläck. `getCoalescedEvents` behålls; dubblettpunkter hoppas över.
- Predikterade punkter (`getPredictedEvents`) tas bort – de kräver att man suddar ut gissningen varje bildruta, vilket bryter mot inkrementell ritning.
- Full omritning sker bara vid storleksändring, Ångra och Rensa.

**Sudd:**
- Varje streck har en cachad omslutande rektangel (bbox). `erase` testar bara streck vars bbox (utökad med suddradien) skär suddets väg; övriga streck lämnas orörda utan att punkterna gås igenom.
- Efter en sudd-rörelse ritas bara det berörda området om: rensa (clip) unionen av de påverkade strecken bbox:ar före och efter klippningen, och rita om de streck som skär det området. Sudd-delarna får egna bbox:ar.
- Sudd-ringen (markören) ritas på en separat, ovanpåliggande canvas som saknar bläck, så att den kan rensas varje bildruta utan att bläcket ritas om. Den canvasen tar inte emot pekhändelser (`pointer-events: none`).

**Bevaras oförändrat:** palm rejection (touch ignoreras när en Pencil setts; handflata som landat före pennan avbryts), blockering av touch/contextmenu/selectstart, pointer capture, Ångra (historik ≤ 200), Rensa, `onChange(hasInk)`, `CanvasHandle.canvas()/hasInk()`, att bitmappen behålls när ytan är dold (display:none), aria-label och verktygsknapparna.

**Storlek:**
- Rutans höjd = avståndet från rutans överkant till skärmens nederkant (`visualViewport.height` om det finns, annars `innerHeight`), minus plats för knappraden under (knappen "Rätta" / svarsfältet i räknekort, ca 88 px), men aldrig under 420 px. Mäts när rutan monteras och vid storleksändring/rotation, med sidan i sitt nuvarande scrolläge räknat från dokumentets topp (så att höjden inte ändras bara för att man scrollar).
- Vid ny storlek ritas allt bläck om från punkterna (koordinater i CSS-px; bläck utanför en smalare yta klipps som i dag).
- Gäller både fritextkort (`OpenCard`) och räknekort (`CalcCard`); `height`-propen ersätts av den automatiska höjden (en `minHeight` får finnas).
- perfect-freehand-beroendet och `outline`/`tracePath` tas bort om inget annat använder dem.

### Test
- Enhetstester för: bbox-beräkning, att `erase` hoppar över streck utanför suddets bbox och ger samma resultat som i dag för träffade streck, kurvbitsgeometrin (mittpunkter), och höjdberäkningen (min 420, minus reserv).
- Befintliga tester för Canvas, OpenCard (handskrift) och CalcCard ska fortsatt passera.
- Manuell kontroll på iPad av Axel: lång uträkning som fyller rutan, sudda mycket, jämför känslan.

### Lämnat åt byggaren
Exakt `BAS`-bredd (handwriting-ml: 0,5 mm ≈ 3 CSS-px vid full tryck), exakt reserv under rutan, och hur dirty-rect-omritningen struktureras i koden.

---

## B. Flervalsfacit som pekar fel

### Varför
Svarsalternativen slumpas (måste vara kvar: rätt svar ligger nästan alltid först i lagrad ordning). Men ca 70 av 498 aktiva flervalskort har ett facit (`reference_answer_md`) som hänvisar till plats – "Alternativ 2 är tenor swap", "Alternativ (e)…", "Första alternativet stämmer", "Det tredje gäller…" – och pekar därför ofta fel. (53 i TPPE29, 17 i TATA77, enligt regex mot databasen 2026-12-19.)

### Tillvägagångssätt (valt: 1)
1. **Skriv om facit så det hänvisar till innehåll (valt)**: robust, osynligt i appen, och en regel i kursbank-skillen hindrar nya.
2. Fasta etiketter efter lagrad ordning: billigt men ordningen blir 3, 1, 4, 2 och "första" blir tvetydigt.
3. Automatisk översättning av hänvisningar vid visning: skört, många skrivsätt missas.

### Design
- **Hitta korten:** alla flervalskort (`choices` satt, status ≠ rejected) vars `reference_answer_md` – eller `prompt_md`/något alternativ – hänvisar till ett alternativ via plats: "alternativ N", "(a)–(f)", "första/andra/…/sista alternativet/påståendet", "det tredje", "1–3", "1 och 2" osv. Regexen är ett första filter; varje träff och ett stickprov av icke-träffar läses manuellt.
- **Skriv om:** ersätt varje platshänvisning med en kort innehållsbeskrivning av alternativet (t.ex. "Rörlig mot rörlig med olika tenor är en tenor swap"). Ämnesinnehåll, källhänvisningar och längd behålls i övrigt; inget nytt sakinnehåll läggs till.
- **Var:** i de lokala bankfilerna (`bank/tppe29/bank.json`, `bank/tata77.json`) och därefter uppladdning med kursbankens befintliga uppladdare, så att lokal bank och databas är i synk och `content_hash` stämmer. Kort som är markerade `admin-edited` i databasen (Axels egna ändringar) skrivs om direkt i databasen i stället och behåller markeringen.
- **Förebygg:** lägg till en regel i kursbank-skillen (kortreglerna i `.claude/skills/kursbank/references/cards.md` och verifieringen) att facit och alternativ aldrig får hänvisa till ett alternativs plats eller bokstav/nummer, eftersom ordningen slumpas.
- **Kontroll:** efter uppladdning ger regexen 0 träffar i databasen; lista över ändrade kort (id + före/efter) läggs i en körsammanfattning under `bank/<kurs>/runs/`.

### Icke-mål
Ingen ändring av appens flervalslogik eller slumpning; inga andra innehållsändringar på korten.
