import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { fitHeight } from './fitHeight'
import { BASE_WIDTH, boxesTouch, drawPieces, drawStroke, drawTail, erase, extendBox, makeStroke, padBox, tailBox, unionBox, type Box, type Point, type Stroke } from './ink'

export interface CanvasHandle {
  canvas(): HTMLCanvasElement | null
  hasInk(): boolean
}

const INK = '#1D2A8C'
const ERASER_R = 12
const MAX_HISTORY = 200

type Tool = 'pen' | 'eraser'
type Active = {
  id: number
  touch: boolean
  rect: DOMRect
  stroke?: Stroke // pen gesture
  drawn: number // pen gesture: points of `stroke` already on the canvas
  before?: Stroke[] // eraser gesture: strokes when it started
  last?: Point // eraser gesture: previous position
}

// looked up at call time so tests (and browsers without rAF) can substitute them
const raf = (cb: () => void): number =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelRaf = (id: number) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : window.clearTimeout(id))

/**
 * Handwriting pad. Ink is drawn incrementally (only the new pieces of the current stroke, at most
 * once per frame) on a low-latency canvas; erasing repaints only the area around the touched
 * strokes; the eraser ring lives on a separate overlay so it never forces an ink repaint.
 */
export function Canvas({ ref, onChange }: { ref?: Ref<CanvasHandle>; onChange?: (hasInk: boolean) => void }) {
  const area = useRef<HTMLDivElement>(null)
  const el = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<Stroke[]>([])
  const history = useRef<Stroke[][]>([])
  const active = useRef<Active | null>(null)
  const dirty = useRef<Box | null>(null) // area to repaint at the next frame after erasing
  const penSeen = useRef(false)
  const ringShown = useRef(false) // the eraser ring is on the overlay
  const tip = useRef<Box | null>(null) // device-px area of the live tip on the overlay
  const frame = useRef(0)
  const [tool, setTool] = useState<Tool>('pen')
  const [height, setHeight] = useState(420)

  const dpr = () => window.devicePixelRatio || 1

  function inkCtx(): CanvasRenderingContext2D | null {
    const ctx = (el.current?.getContext('2d', { desynchronized: true }) as CanvasRenderingContext2D | null) ?? null
    if (ctx) {
      ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0)
      ctx.strokeStyle = INK
    }
    return ctx
  }

  function redrawAll() {
    const c = el.current
    const ctx = inkCtx()
    if (!c || !ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0)
    for (const s of strokes.current) drawStroke(ctx, s)
    const a = active.current
    if (a?.stroke) a.drawn = drawPieces(ctx, a.stroke, 0)
  }

  function redrawRegion(box: Box) {
    const ctx = inkCtx()
    if (!ctx) return
    const p = padBox(box, BASE_WIDTH * 2)
    // whole device pixels, so the antialiased clip edge never leaves a faint seam in the ink
    const d = dpr()
    const r = { x0: Math.floor(p.x0 * d) / d, y0: Math.floor(p.y0 * d) / d, x1: Math.ceil(p.x1 * d) / d, y1: Math.ceil(p.y1 * d) / d }
    const w = r.x1 - r.x0
    const h = r.y1 - r.y0
    ctx.save()
    ctx.beginPath()
    ctx.rect(r.x0, r.y0, w, h)
    ctx.clip()
    ctx.clearRect(r.x0, r.y0, w, h)
    for (const s of strokes.current) if (boxesTouch(padBox(s.box, BASE_WIDTH), r)) drawStroke(ctx, s)
    ctx.restore()
  }

  function drawOverlay() {
    const o = overlay.current
    const ctx = o?.getContext('2d')
    const a = active.current
    if (!a?.last && !ringShown.current) return // nothing on the overlay and nothing to draw
    if (!o || !ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, o.width, o.height)
    ringShown.current = !!a?.last
    if (!a?.last) return
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0)
    ctx.beginPath()
    ctx.arc(a.last.x, a.last.y, ERASER_R, 0, Math.PI * 2)
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(60, 64, 80, 0.45)'
    ctx.stroke()
  }

  /**
   * The newest span (last two samples) on the overlay. The ink canvas only gets a span once the
   * sample after it has arrived, since the spline needs it to bend right; without the tip the ink
   * would trail a whole sample (about a frame, 20-30 px when writing fast) behind the pen.
   */
  function drawTip() {
    const ctx = overlay.current?.getContext('2d')
    if (!ctx) return
    const old = tip.current
    if (old) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(old.x0, old.y0, old.x1 - old.x0, old.y1 - old.y0)
      tip.current = null
    }
    const s = active.current?.stroke
    const b = s && tailBox(s)
    if (!s || !b) return
    const d = dpr()
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.strokeStyle = INK
    drawTail(ctx, s)
    const p = padBox(b, BASE_WIDTH + 1)
    tip.current = { x0: Math.floor(p.x0 * d), y0: Math.floor(p.y0 * d), x1: Math.ceil(p.x1 * d), y1: Math.ceil(p.y1 * d) }
  }

  function onFrame() {
    frame.current = 0
    if (dirty.current) {
      redrawRegion(dirty.current)
      dirty.current = null
    }
    const a = active.current
    if (a?.stroke) {
      const ctx = inkCtx()
      if (ctx) a.drawn = drawPieces(ctx, a.stroke, a.drawn)
    }
    if (a?.stroke || tip.current) drawTip()
    drawOverlay()
  }

  function schedule() {
    if (!frame.current) frame.current = raf(onFrame)
  }

  /** Runs a pending frame now, so the bitmap holds everything drawn so far. */
  function flush() {
    if (!frame.current) return
    cancelRaf(frame.current)
    onFrame()
  }

  useImperativeHandle(ref, () => ({
    canvas: () => {
      flush()
      return el.current
    },
    hasInk: () => strokes.current.length > 0,
  }))

  /** Sizes both bitmaps to the laid-out canvas and repaints all ink from the stored points. */
  function resizeBitmaps() {
    const c = el.current
    if (!c) return
    const r = c.getBoundingClientRect()
    // hidden (display:none, e.g. after answering): keep the bitmap so a later export still works
    if (!r.width || !r.height) return
    const width = Math.round(r.width * dpr())
    const height = Math.round(r.height * dpr())
    // setting a canvas size wipes it even when unchanged, and the repaint grows with the ink
    if (c.width === width && c.height === height) return
    for (const cv of [c, overlay.current]) {
      if (!cv) continue
      cv.width = width
      cv.height = height
    }
    ringShown.current = false
    tip.current = null
    redrawAll()
    drawOverlay()
  }

  // the bitmaps follow the pad's height
  useLayoutEffect(resizeBitmaps, [height])

  useEffect(() => {
    const c = el.current
    if (!c) return
    const fit = () => {
      const a = area.current
      if (!a) return
      const r = a.getBoundingClientRect()
      if (!r.width || !r.height) return // hidden: keep the current size
      // the layout viewport: unlike visualViewport it does not shrink with pinch zoom, the
      // on-screen keyboard or Safari's collapsing toolbar, so the pad does not jump while scrolling
      const viewport = document.documentElement.clientHeight || window.innerHeight
      setHeight(fitHeight(r.top + window.scrollY, viewport))
    }
    const onResize = () => {
      fit()
      resizeBitmaps()
    }
    fit()
    // iPadOS starts text selection, the magnifier or Scribble on long presses unless touches are cancelled
    const block = (e: Event) => e.preventDefault()
    const noSelect = (e: Event) => {
      if (active.current) e.preventDefault()
    }
    c.addEventListener('touchstart', block, { passive: false })
    c.addEventListener('touchmove', block, { passive: false })
    c.addEventListener('contextmenu', block)
    document.addEventListener('selectstart', noSelect)
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      c.removeEventListener('touchstart', block)
      c.removeEventListener('touchmove', block)
      c.removeEventListener('contextmenu', block)
      document.removeEventListener('selectstart', noSelect)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
      if (frame.current) cancelRaf(frame.current)
    }
  }, [])

  const notify = () => onChange?.(strokes.current.length > 0)
  const remember = (prev: Stroke[]) => {
    history.current.push(prev)
    if (history.current.length > MAX_HISTORY) history.current.shift()
  }

  const pos = (a: Active, e: PointerEvent): Point => ({
    x: e.clientX - a.rect.left,
    y: e.clientY - a.rect.top,
    p: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5,
  })

  /** All samples of the event. Where the browser coalesces (Chromium) this gives every Pencil sample;
   * iPadOS Safari, measured in handwriting-ml data, delivers about one per frame, so the spline in ink.ts
   * smooths the gaps. */
  const samples = (e: PointerEvent): PointerEvent[] => {
    const list = e.getCoalescedEvents?.()
    return list && list.length ? list : [e]
  }

  function eraseTo(a: Active, pt: Point) {
    const res = erase(strokes.current, a.last ?? pt, pt, ERASER_R)
    a.last = pt
    if (!res) return
    strokes.current = res.strokes
    dirty.current = unionBox(dirty.current, res.dirty)
  }

  function cancelActive() {
    const a = active.current
    active.current = null
    if (a?.before && strokes.current !== a.before) strokes.current = a.before
    // a half-drawn stroke or a partial erase is already on the canvas
    dirty.current = null
    redrawAll()
    schedule()
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    const isPen = e.pointerType === 'pen'
    if (isPen) {
      penSeen.current = true
      if (active.current?.touch) cancelActive() // the palm landed before the pen
    } else if (e.pointerType === 'touch' && penSeen.current) {
      return // palm rejection once a pen is in use
    }
    if (active.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const a: Active = { id: e.pointerId, touch: e.pointerType === 'touch', rect: e.currentTarget.getBoundingClientRect(), drawn: 0 }
    active.current = a
    const pt = pos(a, e.nativeEvent)
    if (tool === 'pen') a.stroke = makeStroke([pt], isPen)
    else {
      a.before = strokes.current
      eraseTo(a, pt)
    }
    schedule()
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || e.pointerId !== a.id) return
    for (const ev of samples(e.nativeEvent)) {
      const pt = pos(a, ev)
      if (a.stroke) {
        const pts = a.stroke.points
        const last = pts[pts.length - 1]
        if (last.x === pt.x && last.y === pt.y) continue
        pts.push(pt)
        a.stroke.box = extendBox(a.stroke.box, pt)
      } else eraseTo(a, pt)
    }
    schedule()
  }

  function up(e: React.PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || e.pointerId !== a.id) return
    if (a.stroke) {
      const ctx = inkCtx()
      if (ctx) {
        a.drawn = drawPieces(ctx, a.stroke, a.drawn)
        drawTail(ctx, a.stroke)
      }
      active.current = null
      remember(strokes.current)
      // while drawing the box only follows the points; the stored one also holds the curve's bulges
      strokes.current = [...strokes.current, makeStroke(a.stroke.points, a.stroke.pen)]
    } else {
      active.current = null
      if (a.before && strokes.current !== a.before) remember(a.before)
    }
    schedule()
    notify()
  }

  /** Undo/Rensa during an erase gesture: the gesture now starts from the new state, so lifting
   * the eraser does not push the state that was just undone back into the history. */
  function restartEraseGesture() {
    const a = active.current
    if (a?.before) a.before = strokes.current
  }

  const undo = () => {
    const prev = history.current.pop()
    if (!prev) return
    strokes.current = prev
    restartEraseGesture()
    dirty.current = null
    redrawAll()
    notify()
  }
  const clear = () => {
    if (!strokes.current.length) return
    remember(strokes.current)
    strokes.current = []
    restartEraseGesture()
    dirty.current = null
    redrawAll()
    notify()
  }

  return (
    <div ref={area} className="pen-area" style={{ height }}>
      <canvas
        ref={el}
        aria-label="Rityta för handskrivet svar"
        className={tool === 'eraser' ? 'erasing' : undefined}
        style={{ width: '100%', height: '100%', touchAction: 'none', display: 'block' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <canvas ref={overlay} className="pen-overlay" aria-hidden="true" />
      <div className="pen-tools">
        <button className="btn" aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}>Penna</button>
        <button className="btn" aria-pressed={tool === 'eraser'} onClick={() => setTool('eraser')}>Sudd</button>
        <button className="btn" onClick={undo}>Ångra</button>
        <button className="btn" onClick={clear}>Rensa</button>
      </div>
    </div>
  )
}
