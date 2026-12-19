# Rityta och flervalsfacit – implementationsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gör ritytan snabb oavsett mängd bläck och lika hög som skärmen, och skriv om flervalsfacit som hänvisar till alternativens plats.

**Architecture:** Bläcket ritas inkrementellt som tryckkänsliga kvadratiska kurvbitar (som `handwriting-ml/collect/static/index.html`) på en `desynchronized` canvas; suddet använder bbox-gallring och omritning av bara det smutsiga området; suddringen ligger på en egen overlay-canvas. Höjden beräknas av en ren funktion. Facit skrivs om i TPPE29:s parts (merge + upload) och i TATA77 direkt i databasen.

**Tech Stack:** React 19 + TypeScript, Vite, Vitest/jsdom, Supabase.

**Spec:** `docs/superpowers/specs/2026-12-19-rityta-och-mc-facit-design.md`

## Global Constraints

- Minsta höjd på rytan: 420 px. Reserv under rytan: 88 px.
- Linjebredd per kurvbit: `BASE_WIDTH × (0.4 + 0.6·p)`, `BASE_WIDTH = 3` CSS-px; `p` = Pencil-tryck, 0.5 för touch/mus. Runda ändar. Bläckfärg `#1D2A8C` (oförändrad). Suddradie 12 px (oförändrad). Historik ≤ 200 (oförändrad).
- `perfect-freehand` tas bort ur `package.json` när inget importerar det.
- Befintliga radslut bevaras: CRLF-filer förblir CRLF (kontrollera med `git diff --stat` mot `git diff --stat --ignore-cr-at-eol` före varje commit; siffrorna ska vara lika).
- Facit: ersätt bara platshänvisningar; inget nytt sakinnehåll; ändra inte `choices`, `correct` eller annat än den text som hänvisar.
- Kursbank-reglerna gäller för TPPE29: korten når databasen bara via `npx tsx scripts/kursbank/upload.ts bank/tppe29` (först `--dry-run`).

## Review Focus

1. Pencil + vilande handflata under långa uträkningar: touch får aldrig rita eller sudda när en penna setts (befintliga tester ska passera oförändrade).
2. "Hitta mitt fel" på räknekort efter att rytan dolts: `canvas()` ska ge en bitmap med allt bläck (befintligt test för dold resize + nytt test att export efter ett pågående rAF ritar klart).
3. Rotation/storleksändring mitt i: allt bläck ritas om från punkterna, inget försvinner inom den nya ytan.
4. Sudd över en lång uträkning: bara streck nära suddet berörs; ett streck långt bort är samma objekt (referens) efteråt.
5. Ångra efter sudd och efter Rensa återställer exakt föregående bläck.

---

### Task 1: Bläckgeometri utan perfect-freehand (`ink.ts`)

**Files:**
- Modify: `src/handwriting/ink.ts`
- Modify: `package.json`, `package-lock.json` (ta bort `perfect-freehand`)
- Test: `tests/handwriting/ink.test.ts`

**Interfaces:**
- Produces:
  - `type Point = { x: number; y: number; p: number }`
  - `type Box = { x0: number; y0: number; x1: number; y1: number }`
  - `type Stroke = { points: Point[]; pen: boolean; box: Box }`
  - `const BASE_WIDTH = 3`
  - `makeStroke(points: Point[], pen: boolean): Stroke` – beräknar `box`.
  - `extendBox(box: Box, pt: Point): Box` (ny box, används medan strecket växer)
  - `padBox(box: Box, r: number): Box`, `unionBox(a: Box | null, b: Box): Box`, `boxesTouch(a: Box, b: Box): boolean`
  - `widthAt(p: number): number` = `BASE_WIDTH * (0.4 + 0.6 * p)`
  - `type InkCtx = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'stroke'> & { lineWidth: number; lineCap: CanvasLineCap; strokeStyle: string | CanvasGradient | CanvasPattern }`
  - `drawPieces(ctx: InkCtx, s: Stroke, from: number): number` – ritar prick om `from === 0`, sedan kurvbit k för k = max(from,1)…n−1; returnerar n (nytt `drawnUpTo`).
  - `drawTail(ctx: InkCtx, s: Stroke): void` – rak linje från mitten av (n−2, n−1) till punkt n−1; inget om n < 2.
  - `drawStroke(ctx: InkCtx, s: Stroke): void` = `drawPieces(ctx, s, 0)` + `drawTail`.
  - `erase(strokes: Stroke[], a: XY, b: XY, r: number): { strokes: Stroke[]; dirty: Box } | null` – som i dag, men streck vars `padBox(box, r)` inte rör suddsegmentets box hoppas över utan att punkterna läses och behålls som samma objekt; `dirty` = union av berörda strecks gamla boxar; delarna får egna boxar via `makeStroke`.

Kurvbit k (som i handwriting-ml): från `k >= 2 ? mid(pts[k-2], pts[k-1]) : pts[0]` via kontrollpunkt `pts[k-1]` till `mid(pts[k-1], pts[k])`, bredd `widthAt(pts[k-1].p)`.

- [ ] **Step 1: Skriv om testerna.** Behåll de fyra befintliga `erase`-testerna men anpassa till `{ strokes }`-formen och `makeStroke` i hjälparna; ta bort `outline`/`tracePath`-tester. Lägg till:
  - `makeStroke computes the bounding box` – `makeStroke([{x:5,y:9,p:.5},{x:1,y:2,p:.5}], true).box` toEqual `{x0:1,y0:2,x1:5,y1:9}`.
  - `erase skips strokes far from the eraser and keeps them by reference` – `far = line(0,100,500)`, `near = line(0,100)`; `erase([far, near], {x:50,y:0}, {x:50,y:0}, 5)!.strokes[0]` toBe `far`.
  - `erase reports the old box of touched strokes as dirty` – för `line(0,100)` raderad i mitten: `dirty` toEqual `{x0:0,y0:0,x1:100,y1:0}`.
  - `drawPieces draws a dot then one curve per new point` – fejk-ctx med `vi.fn()`; tre punkter, `drawPieces(ctx, s, 0)` → returnerar 3, `quadraticCurveTo` anropad 2 gånger; därefter en fjärde punkt pushad och `drawPieces(ctx, s, 3)` → `quadraticCurveTo` totalt 3 gånger (bara den nya biten ritad).
  - `widthAt scales with pressure` – `widthAt(1)` toBe 3, `widthAt(0)` toBeCloseTo 1.2.
- [ ] **Step 2:** `npx vitest run tests/handwriting/ink.test.ts` → FAIL (saknade exporter).
- [ ] **Step 3:** Implementera interfacet ovan i `ink.ts`; ta bort `outline`, `tracePath` och importen av perfect-freehand.
- [ ] **Step 4:** `npx vitest run tests/handwriting/ink.test.ts` → PASS.
- [ ] **Step 5:** `npm uninstall perfect-freehand` (Canvas.tsx kompilerar inte förrän Task 2 – kör inte `tsc` här).
- [ ] **Step 6: Commit** `feat: pressure-width ink pieces and bbox-culled eraser` (ink.ts, ink.test.ts, package.json, package-lock.json).

### Task 2: Inkrementell Canvas med overlay för suddet

**Files:**
- Modify: `src/handwriting/Canvas.tsx`
- Modify: `src/styles/app.css` (overlay-canvasens position)
- Test: `tests/handwriting/Canvas.test.tsx`

**Interfaces:**
- Consumes: allt från Task 1.
- Produces: oförändrat `CanvasHandle { canvas(): HTMLCanvasElement | null; hasInk(): boolean }` och `Canvas({ ref, onChange, height? })` (height ersätts i Task 3).

Beteende:
- Bläck-ctx: `getContext('2d', { desynchronized: true })`, transform `dpr`, `lineCap 'round'`, `strokeStyle INK`.
- `down` (penna): `active.stroke = makeStroke([pt], isPen)`, `drawnUpTo = 0`, schemalägg frame.
- `move`: för varje coalesced sample, hoppa över dubbletter (samma x, y), pusha och `extendBox`. Schemalägg en frame (`requestAnimationFrame`, högst en åt gången); ingen synkron ritning per event. Inga predikterade punkter.
- Frame: `drawnUpTo = drawPieces(ctx, stroke, drawnUpTo)` – ingen `clearRect`, ingen `drawImage`.
- `up`/`cancel`: rita kvarvarande bitar + `drawTail`, lägg strecket i `strokes` med historik. Ingen omritning av övrigt bläck.
- Sudd: `erase` → om träff: `redrawRegion(padBox(dirty, ERASER_R + BASE_WIDTH))` = `save`, `beginPath/rect/clip` på regionen, `clearRect` av regionen, `drawStroke` för varje streck vars box rör regionen, `restore`. Suddringen ritas på overlay-canvasen (full rensning av overlay varje frame är billigt, den har inget bläck).
- `redrawAll()` (rensa + `drawStroke` för alla) bara vid resize, Ångra, Rensa och `cancelActive` som återställer `before`.
- `canvas()`: om en frame väntar, kör den synkront först, returnera bläckcanvasen.
- Overlay: en andra `<canvas aria-hidden>` absolut positionerad över bläckcanvasen, `pointer-events: none`, samma storlek och dpr.

- [ ] **Step 1: Tester.** I `Canvas.test.tsx`, lägg en hjälpare som stubbar `HTMLCanvasElement.prototype.getContext` med ett fejk-ctx-objekt (alla metoder `vi.fn()`, `canvas`-referens) och `requestAnimationFrame` som kör callbacks synkront via en kö som testet tömmer. Ta bort testet `predicted pen points are only drawn ahead…`, ersätt med `predicted pen points are ignored` (samma uppställning, förväntan oförändrad: sudd vid (10,10) tömmer). Nya tester:
  - `pen moves never clear or repaint the ink canvas` – efter `drag` med 20 punkter på bläck-ctx: `clearRect` och `drawImage` inte anropade efter första frame; `quadraticCurveTo` anropad ≥ 18 gånger totalt.
  - `the ink canvas asks for a desynchronized context` – `getContext` anropad med `('2d', { desynchronized: true })`.
  - `erasing only clears the region around touched strokes` – rita streck vid y=10 och ett vid y=400 (bredd 600, höjd 600 via `getBoundingClientRect`-mock); sudda vid (25,10): sista `clearRect`-anropet på bläck-ctx har höjd < 100.
  - `export finishes a pending frame first` – pointerDown + pointerMove utan att tömma rAF-kön, sedan `ref.current.canvas()` → `quadraticCurveTo` har anropats.
  - Alla befintliga tester (prick, sudd+ångra, handflata, rensa+ångra, dold resize) ska passera oförändrade.
- [ ] **Step 2:** `npx vitest run tests/handwriting` → nya FAIL.
- [ ] **Step 3:** Implementera beteendet ovan i `Canvas.tsx` och overlay-CSS (`.pen-area .pen-overlay { position:absolute; inset:0; pointer-events:none; }`).
- [ ] **Step 4:** `npx vitest run` → alla PASS; `npx tsc -b` → inga fel.
- [ ] **Step 5: Commit** `feat: incremental low-latency drawing and region-only erase` (Canvas.tsx, app.css, Canvas.test.tsx).

### Task 3: Rytan fyller skärmen

**Files:**
- Create: `src/handwriting/fitHeight.ts`
- Modify: `src/handwriting/Canvas.tsx`, `src/cards/OpenCard.tsx`, `src/cards/CalcCard.tsx` (om de skickar `height`)
- Test: `tests/handwriting/fitHeight.test.ts`, `tests/handwriting/Canvas.test.tsx`

**Interfaces:**
- Produces: `fitHeight(topInDocument: number, viewportHeight: number, reserve = 88, min = 420): number` = `max(min, round(viewportHeight - topInDocument - reserve))`.

Canvas mäter vid montering och vid `resize`/`orientationchange`/`visualViewport.resize`: `top = el.getBoundingClientRect().top + window.scrollY` (dokumentposition), `viewport = visualViewport?.height ?? innerHeight`, höjd = `fitHeight(top, viewport)` – dvs. höjden beror på rytans plats i dokumentet, inte på aktuell scroll. Höjden sätts på `.pen-area` via state; när den ändras körs befintlig resize-logik (bitmap + `redrawAll`). Propen `height` tas bort; ingen anropare använder den efter detta.

- [ ] **Step 1: Tester.**
  - `fitHeight fills the viewport below the canvas` – `fitHeight(200, 1000)` toBe 712.
  - `fitHeight never goes below 420` – `fitHeight(800, 1000)` toBe 420.
  - `fitHeight ignores scrolling` – Canvas-test: mocka `getBoundingClientRect().top` = 100 och `window.innerHeight` = 1000 → `.pen-area` har `style.height` `812px`; sätt `scrollY` = 300 och top = −200, skicka `resize` → fortfarande `812px`.
- [ ] **Step 2:** `npx vitest run tests/handwriting` → FAIL.
- [ ] **Step 3:** Implementera `fitHeight.ts` och mätningen i Canvas.
- [ ] **Step 4:** `npx vitest run` och `npx tsc -b` → PASS. `npm run build` → lyckas.
- [ ] **Step 5: Commit** `feat: handwriting area fills the screen height`.
- [ ] **Step 6: Deploy efter Axels ok:** `bash scripts/deploy.sh` (kör tester, bygger, deployar, kontrollerar 200). Be Axel prova på iPad: lång uträkning som fyller rutan, mycket sudd, rotation.

### Task 4: Kursbank-regel mot platshänvisningar

**Files:**
- Modify: `.claude/skills/kursbank/references/cards.md` (stycket om `mc` choices, rad ~108)
- Modify: `.claude/skills/kursbank/references/verify.md` (mc-punkten, rad ~25)

- [ ] **Step 1:** I `cards.md`, efter meningen om `referenceAnswerMd`: "The app shuffles the choices, so never refer to a choice by its position, letter or number ("alternativ 2", "(e)", "första alternativet", "1–3"): name it by its content instead, in `referenceAnswerMd` and in other choices." I `verify.md` mc-punkten: "A `referenceAnswerMd` or choice that points to a choice by position, letter or number → FLAG (choices are shuffled)."
- [ ] **Step 2: Commit** `docs(kursbank): never refer to mc choices by position`.

### Task 5: Skriv om TPPE29-facit

**Files:**
- Modify: `bank/tppe29/parts/L*.json` (gitignored – ingen commit)
- Create/append: `bank/tppe29/runs/2026-12-19.md`

- [ ] **Step 1: Hitta kandidater.** Skript (scratchpad, Node) som läser `bank/tppe29/parts/*.json`, och för varje kort med `choices` listar id, `choices`, `correct` och `referenceAnswerMd` när referensen eller ett alternativ matchar (skiftlägesokänsligt): `alternativ(et|en)?\s*\(?[a-f1-6]\)?`, `(första|andra|tredje|fjärde|femte|sista)\s+(alternativet|påståendet|valet)`, `(det|påstående|påståendena)\s+(första|andra|tredje|fjärde|[1-6])\b`, `\([a-f]\)`, `[1-6]\s*(–|-|och)\s*[1-6]`. Förvänta ca 53 träffar. Läs dessutom 20 slumpade icke-träffar för att hitta skrivsätt som regexen missar; utöka och kör om.
- [ ] **Step 2: Skriv om** varje träff: ersätt platshänvisningen med en kort innehållsbeskrivning av alternativet ("Rörlig mot rörlig med olika tenor är en tenor swap"). "Första alternativet stämmer" blir t.ex. "Rätt är $d=(1+r_e)^{-T}$ …" eller utelämnas om innehållet redan sägs. Behåll källhänvisningar. Spara före/efter per id i en lista.
- [ ] **Step 3: Kontroll lokalt:** skriptet i Step 1 ger 0 träffar; varje ändrat korts `choices`/`correct` är byte-identiska med före.
- [ ] **Step 4:** `npx tsx scripts/kursbank/merge.ts bank/tppe29` → inga fel, inga "published ids missing".
- [ ] **Step 5:** `npx tsx scripts/kursbank/upload.ts bank/tppe29 --dry-run` → planen innehåller bara `update` för de omskrivna id:na (och inga `retire`/`insert` som inte fanns före). Avvikelser: stoppa och rapportera.
- [ ] **Step 6:** `npx tsx scripts/kursbank/upload.ts bank/tppe29` (fristående kommando).
- [ ] **Step 7:** Skriv `bank/tppe29/runs/2026-12-19.md`: syfte, antal kort, dry-run-JSON, och före/efter per id.

### Task 6: Skriv om TATA77-facit och slutkontroll

TATA77 ligger utanför kursbank-pipelinen (alla kort har `content_hash = null`, laddades upp via `bank/sql`), så korten ändras direkt i databasen och i `bank/tata77.json` för att hålla dem i synk.

- [ ] **Step 1:** Samma kandidatsökning som Task 5 Step 1 mot databasen: `select id, choices, correct, reference_answer_md from cards where course_id='TATA77' and choices is not null and status <> 'rejected'` filtrerat med samma mönster (förvänta ca 17), plus stickprov.
- [ ] **Step 2:** Skriv om enligt samma regler; uppdatera med en `update cards set reference_answer_md = … where id = …` per kort (dollar-quoting `$q$…$q$` för LaTeX), och samma text i motsvarande kort i `bank/tata77.json`.
- [ ] **Step 3: Slutkontroll i databasen:** regex-frågan från designen (alla kurser, `choices is not null`, status ≠ rejected) ger 0 rader.
- [ ] **Step 4:** Rapportera till Axel: antal ändrade kort per kurs och sökväg till körsammanfattningen.
