export type Point = { x: number; y: number; p: number }
export type Box = { x0: number; y0: number; x1: number; y1: number }
/** `pen` = the points carry real stylus pressure. `box` = bounding box of the points (CSS px). */
export type Stroke = { points: Point[]; pen: boolean; box: Box }
type XY = { x: number; y: number }

/** Line width in CSS px at full pressure. */
export const BASE_WIDTH = 3

export const widthAt = (p: number) => BASE_WIDTH * (0.4 + 0.6 * p)

export function extendBox(b: Box, q: XY): Box {
  return { x0: Math.min(b.x0, q.x), y0: Math.min(b.y0, q.y), x1: Math.max(b.x1, q.x), y1: Math.max(b.y1, q.y) }
}

/** The box holds the drawn curve, not only the points: the spline can swing a few px past them. */
export function makeStroke(points: Point[], pen: boolean): Stroke {
  let box: Box = { x0: points[0].x, y0: points[0].y, x1: points[0].x, y1: points[0].y }
  for (let i = 1; i < points.length; i++) box = extendBox(box, points[i])
  for (let i = 0; i + 1 < points.length; i++) {
    const c = spanControls(...spanAt(points, i))
    // a Bézier curve stays inside the hull of its control points
    if (c) box = extendBox(extendBox(box, c.b1), c.b2)
  }
  return { points, pen, box }
}

export const padBox = (b: Box, r: number): Box => ({ x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r })
export const unionBox = (a: Box | null, b: Box): Box =>
  a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : b
export const boxesTouch = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1

export type InkCtx = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'stroke'> & {
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
}

/** Sub-segments whose widths differ less than this share one path: one stroke() call instead of many. */
const WIDTH_STEP = 0.15

/** Longest straight sub-segment, CSS px. Short enough that a curve looks round. */
const STEP = 2

const dist = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y)
/** The point mirrored through `c`: a phantom neighbour for the ends of a stroke. */
const mirror = (c: XY, a: XY): XY => ({ x: 2 * c.x - a.x, y: 2 * c.y - a.y })

/**
 * Draws the curve from p1 to p2 of a centripetal Catmull-Rom spline through p0..p3, as short
 * straight sub-segments whose width moves smoothly from p1's pressure to p2's. iPadOS Safari
 * delivers about one sample per frame, so fast writing leaves 20-30 px between samples; the
 * spline goes through every sample and the width never jumps at a sample.
 */
/** The four points that shape the span from pts[i] to pts[i+1], with phantoms past the ends. */
function spanAt(pts: Point[], i: number): [XY, Point, Point, XY] {
  const a = pts[i]
  const b = pts[i + 1]
  return [i >= 1 ? pts[i - 1] : mirror(a, b), a, b, i + 2 < pts.length ? pts[i + 2] : mirror(b, a)]
}

/** The span p1→p2 of a centripetal Catmull-Rom spline through p0..p3 as Bézier controls b1, b2. */
function spanControls(p0: XY, p1: XY, p2: XY, p3: XY): { b1: XY; b2: XY } | null {
  const d2 = Math.sqrt(dist(p1, p2))
  if (d2 === 0) return null
  const d1 = Math.sqrt(dist(p0, p1))
  const d3 = Math.sqrt(dist(p2, p3))
  const b1 =
    d1 === 0
      ? p1
      : {
          x: (d1 * d1 * p2.x - d2 * d2 * p0.x + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1.x) / (3 * d1 * (d1 + d2)),
          y: (d1 * d1 * p2.y - d2 * d2 * p0.y + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1.y) / (3 * d1 * (d1 + d2)),
        }
  const b2 =
    d3 === 0
      ? p2
      : {
          x: (d3 * d3 * p1.x - d2 * d2 * p3.x + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2.x) / (3 * d3 * (d3 + d2)),
          y: (d3 * d3 * p1.y - d2 * d2 * p3.y + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2.y) / (3 * d3 * (d3 + d2)),
        }
  return { b1, b2 }
}

/**
 * Draws the span pts[i]→pts[i+1] as short straight sub-segments whose width moves smoothly from
 * one sample's pressure to the next. iPadOS Safari delivers about one sample per frame, so fast
 * writing leaves 20-30 px between samples; the spline goes through every sample and the width
 * never jumps at a sample.
 */
function drawSpan(ctx: InkCtx, pts: Point[], i: number) {
  const [p0, p1, p2, p3] = spanAt(pts, i)
  const c = spanControls(p0, p1, p2, p3)
  if (!c) return
  const { b1, b2 } = c
  // the control polygon is never shorter than the curve, so no sub-segment exceeds STEP
  const n = Math.max(1, Math.ceil((dist(p1, b1) + dist(b1, b2) + dist(b2, p2)) / STEP))
  const w1 = widthAt(p1.p)
  const w2 = widthAt(p2.p)
  // stroke() is the expensive call: sub-segments of nearly the same width go into one path
  let w = w1 + (w2 - w1) * (0.5 / n)
  ctx.lineWidth = w
  ctx.beginPath()
  ctx.moveTo(p1.x, p1.y)
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    const q =
      i === n
        ? p2
        : {
            x: u * u * u * p1.x + 3 * u * u * t * b1.x + 3 * u * t * t * b2.x + t * t * t * p2.x,
            y: u * u * u * p1.y + 3 * u * u * t * b1.y + 3 * u * t * t * b2.y + t * t * t * p2.y,
          }
    ctx.lineTo(q.x, q.y)
    if (i === n) break
    const next = w1 + (w2 - w1) * ((i + 0.5) / n)
    if (Math.abs(next - w) >= WIDTH_STEP) {
      ctx.stroke()
      w = next
      ctx.lineWidth = w
      ctx.beginPath()
      ctx.moveTo(q.x, q.y)
    }
  }
  ctx.stroke()
}

/**
 * Draws the parts of `s` that became possible since `from` points had been drawn: a dot for the
 * first point, then for each new point k the span from point k-2 to point k-1 (the spline needs
 * the point after a span to bend it right). Returns the new number of drawn points.
 */
export function drawPieces(ctx: InkCtx, s: Stroke, from: number): number {
  const pts = s.points
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (from === 0 && pts.length) {
    const q = pts[0]
    ctx.lineWidth = widthAt(q.p)
    ctx.beginPath()
    ctx.moveTo(q.x, q.y)
    ctx.lineTo(q.x, q.y)
    ctx.stroke()
  }
  for (let k = Math.max(from, 2); k < pts.length; k++) drawSpan(ctx, pts, k - 2)
  return pts.length
}

/** The last span, up to the stroke's real end. */
export function drawTail(ctx: InkCtx, s: Stroke) {
  const n = s.points.length
  if (n < 2) return
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  drawSpan(ctx, s.points, n - 2)
}

/** What drawTail covers (without the line width), or null for a stroke of one point. */
export function tailBox(s: Stroke): Box | null {
  const n = s.points.length
  if (n < 2) return null
  const [p0, p1, p2, p3] = spanAt(s.points, n - 2)
  let box: Box = extendBox({ x0: p1.x, y0: p1.y, x1: p1.x, y1: p1.y }, p2)
  const c = spanControls(p0, p1, p2, p3)
  if (c) box = extendBox(extendBox(box, c.b1), c.b2)
  return box
}

export function drawStroke(ctx: InkCtx, s: Stroke) {
  drawPieces(ctx, s, 0)
  drawTail(ctx, s)
}

function distToSeg(q: XY, a: XY, b: XY): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2))
  return Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy))
}

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

function segDist(p1: XY, p2: XY, a: XY, b: XY): number {
  const d1 = cross(a, b, p1)
  const d2 = cross(a, b, p2)
  const d3 = cross(p1, p2, a)
  const d4 = cross(p1, p2, b)
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0
  return Math.min(distToSeg(p1, a, b), distToSeg(p2, a, b), distToSeg(a, p1, p2), distToSeg(b, p1, p2))
}

/**
 * Erases everything within `r` of the eraser path a→b. Strokes are cut where the eraser passes,
 * so only the touched part disappears. Strokes whose box is out of reach are skipped without
 * reading their points. Returns null when nothing was touched; otherwise the new strokes and
 * `dirty`, the union of the touched strokes' old boxes.
 */
export function erase(strokes: Stroke[], a: XY, b: XY, r: number): { strokes: Stroke[]; dirty: Box } | null {
  const reach = padBox({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }, r)
  let dirty: Box | null = null
  const out: Stroke[] = []
  for (const s of strokes) {
    if (!boxesTouch(s.box, reach)) {
      out.push(s)
      continue
    }
    const pts = s.points
    const runs: Point[][] = []
    let run: Point[] = []
    let cut = false
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i]
      if (distToSeg(q, a, b) <= r) {
        cut = true
        if (run.length) runs.push(run)
        run = []
        continue
      }
      if (run.length && segDist(pts[i - 1], q, a, b) <= r) {
        cut = true
        runs.push(run)
        run = []
      }
      run.push(q)
    }
    if (run.length) runs.push(run)
    if (!cut) {
      out.push(s)
      continue
    }
    dirty = unionBox(dirty, s.box)
    // a lone point left over from a cut would show up as a speck
    for (const part of runs) if (part.length > 1) out.push(makeStroke(part, s.pen))
  }
  return dirty ? { strokes: out, dirty } : null
}
