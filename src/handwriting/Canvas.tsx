import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { fitHeight } from './fitHeight'
import { erase, outline, tracePath, type Point, type Stroke } from './ink'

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
  rect: DOMRect
  stroke?: Stroke // pen gesture
  ahead?: Point[] // pen gesture: where the browser predicts the pen is going; drawn, never kept
  before?: Stroke[] // eraser gesture: strokes when it started
  last?: Point // eraser gesture: previous position
}

// looked up at call time so tests (and browsers without rAF) can substitute them
const raf = (cb: () => void): number =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : window.setTimeout(cb, 16)
const cancelRaf = (id: number) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : window.clearTimeout(id))

/** A stylus contact. Safari and Chrome say so per touch; elsewhere fall back to the last pointer. */
const isStylus = (e: TouchEvent, lastPointer: string) =>
  [...e.changedTouches].some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus') ||
  ([...e.changedTouches].every((t) => (t as Touch & { touchType?: string }).touchType === undefined) && lastPointer === 'pen')

/**
 * Handwriting pad. Only the pen (or a mouse) draws: fingers and palms never leave ink, and two
 * fingers pinch-zoom over the pad like anywhere else on the page. Finished strokes live on an offscreen canvas rendered once; each pen sample
 * draws the live stroke (smoothed by perfect-freehand) right away in the event handler, plus the
 * points the browser predicts, so the ink keeps up with the pen.
 */
export function Canvas({ ref, onChange }: { ref?: Ref<CanvasHandle>; onChange?: (hasInk: boolean) => void }) {
  const area = useRef<HTMLDivElement>(null)
  const el = useRef<HTMLCanvasElement>(null)
  const base = useRef<HTMLCanvasElement | null>(null) // finished strokes, rendered once
  const strokes = useRef<Stroke[]>([])
  const history = useRef<Stroke[][]>([])
  const active = useRef<Active | null>(null)
  const frame = useRef(0)
  const lastPointer = useRef('')
  const [tool, setTool] = useState<Tool>('pen')
  const [height, setHeight] = useState(420)

  useImperativeHandle(ref, () => ({
    canvas: () => {
      if (frame.current) drawNow()
      return el.current
    },
    hasInk: () => strokes.current.length > 0,
  }))

  const dpr = () => window.devicePixelRatio || 1

  function paint(ctx: CanvasRenderingContext2D, list: Stroke[], last: boolean) {
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0)
    ctx.fillStyle = INK
    for (const s of list) {
      tracePath(ctx, outline(s, last))
      ctx.fill()
    }
  }

  function renderBase() {
    const c = el.current
    if (!c) return
    const b = (base.current ??= document.createElement('canvas'))
    if (b.width !== c.width || b.height !== c.height) {
      b.width = c.width
      b.height = c.height
    }
    const ctx = b.getContext('2d')
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, b.width, b.height)
      paint(ctx, strokes.current, true)
    }
    schedule()
  }

  function draw() {
    frame.current = 0
    const c = el.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    if (base.current) ctx.drawImage(base.current, 0, 0)
    const a = active.current
    if (a?.stroke) {
      const live = a.ahead?.length ? { ...a.stroke, points: [...a.stroke.points, ...a.ahead] } : a.stroke
      paint(ctx, [live], false)
    }
    if (a?.last) {
      ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0)
      ctx.beginPath()
      ctx.arc(a.last.x, a.last.y, ERASER_R, 0, Math.PI * 2)
      ctx.lineWidth = 1
      ctx.strokeStyle = 'rgba(60, 64, 80, 0.45)'
      ctx.stroke()
    }
  }

  function schedule() {
    if (!frame.current) frame.current = raf(draw)
  }

  /** Draws right away instead of waiting up to a frame for the next animation callback. */
  function drawNow() {
    if (frame.current) cancelRaf(frame.current)
    draw()
  }

  /** Sizes the bitmap to the laid-out canvas and repaints the ink. */
  function resizeBitmap() {
    const c = el.current
    if (!c) return
    const r = c.getBoundingClientRect()
    // hidden (display:none, e.g. after answering): keep the bitmap so a later export still works
    if (!r.width || !r.height) return
    const width = Math.round(r.width * dpr())
    const height = Math.round(r.height * dpr())
    // setting a canvas size wipes it even when unchanged
    if (c.width === width && c.height === height) return
    c.width = width
    c.height = height
    renderBase()
    drawNow()
  }

  // the bitmap follows the pad's height
  useLayoutEffect(resizeBitmap, [height])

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
      resizeBitmap()
    }
    fit()
    // iPadOS starts text selection, the magnifier or Scribble under the pencil unless its touches are
    // cancelled. Finger touches are left to the browser so two fingers can pinch-zoom (touch-action
    // pinch-zoom keeps a single finger or palm from scrolling), except while the pen writes, so a
    // shifting palm cannot start a zoom mid-stroke.
    const block = (e: Event) => e.preventDefault()
    const onTouchStart = (e: TouchEvent) => {
      if (isStylus(e, lastPointer.current)) e.preventDefault()
    }
    const onTouchMove = (e: TouchEvent) => {
      if (active.current || isStylus(e, lastPointer.current)) e.preventDefault()
    }
    const noSelect = (e: Event) => {
      if (active.current) e.preventDefault()
    }
    c.addEventListener('touchstart', onTouchStart, { passive: false })
    c.addEventListener('touchmove', onTouchMove, { passive: false })
    c.addEventListener('contextmenu', block)
    document.addEventListener('selectstart', noSelect)
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      c.removeEventListener('touchstart', onTouchStart)
      c.removeEventListener('touchmove', onTouchMove)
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

  /** Pencil delivers ~240 samples/s but the browser only dispatches one event per frame. */
  const samples = (e: PointerEvent): PointerEvent[] => {
    const list = e.getCoalescedEvents?.()
    return list && list.length ? list : [e]
  }

  function eraseTo(a: Active, pt: Point): boolean {
    const next = erase(strokes.current, a.last ?? pt, pt, ERASER_R)
    a.last = pt
    if (!next) return false
    strokes.current = next
    return true
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    lastPointer.current = e.pointerType
    if (e.pointerType === 'touch') return // fingers and palms never draw: pen only
    const isPen = e.pointerType === 'pen'
    if (active.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const a: Active = { id: e.pointerId, rect: e.currentTarget.getBoundingClientRect() }
    active.current = a
    const pt = pos(a, e.nativeEvent)
    if (tool === 'pen') {
      a.stroke = { points: [pt], pen: isPen }
      schedule()
    } else {
      a.before = strokes.current
      if (eraseTo(a, pt)) renderBase()
      else schedule()
    }
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || e.pointerId !== a.id) return
    let erased = false
    for (const ev of samples(e.nativeEvent)) {
      const pt = pos(a, ev)
      if (a.stroke) a.stroke.points.push(pt)
      else erased = eraseTo(a, pt) || erased
    }
    if (a.stroke) a.ahead = (e.nativeEvent.getPredictedEvents?.() ?? []).map((ev) => pos(a, ev))
    if (erased) renderBase()
    drawNow()
  }

  function up(e: React.PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || e.pointerId !== a.id) return
    active.current = null
    if (a.stroke) {
      remember(strokes.current)
      strokes.current = [...strokes.current, a.stroke]
      renderBase()
    } else {
      if (a.before && strokes.current !== a.before) remember(a.before)
      schedule()
    }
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
    renderBase()
    notify()
  }
  const clear = () => {
    if (!strokes.current.length) return
    remember(strokes.current)
    strokes.current = []
    restartEraseGesture()
    renderBase()
    notify()
  }

  return (
    <div ref={area} className="pen-area" style={{ height }}>
      <canvas
        ref={el}
        aria-label="Rityta för handskrivet svar"
        className={tool === 'eraser' ? 'erasing' : undefined}
        style={{ width: '100%', height: '100%', touchAction: 'pinch-zoom', display: 'block' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="pen-tools">
        <button className="btn" aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}>Penna</button>
        <button className="btn" aria-pressed={tool === 'eraser'} onClick={() => setTool('eraser')}>Sudd</button>
        <button className="btn" onClick={undo}>Ångra</button>
        <button className="btn" onClick={clear}>Rensa</button>
      </div>
    </div>
  )
}
