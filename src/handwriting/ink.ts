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

export function makeStroke(points: Point[], pen: boolean): Stroke {
  let box: Box = { x0: points[0].x, y0: points[0].y, x1: points[0].x, y1: points[0].y }
  for (let i = 1; i < points.length; i++) box = extendBox(box, points[i])
  return { points, pen, box }
}

export const padBox = (b: Box, r: number): Box => ({ x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r })
export const unionBox = (a: Box | null, b: Box): Box =>
  a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : b
export const boxesTouch = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1

export type InkCtx = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'stroke'> & {
  lineWidth: number
  lineCap: CanvasLineCap
}

const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/**
 * Draws the pieces of `s` that became possible since `from` points had been drawn: a dot for the
 * first point, then for each point k a curve from mid(k-2,k-1) to mid(k-1,k) through point k-1.
 * Returns the new number of drawn points.
 */
export function drawPieces(ctx: InkCtx, s: Stroke, from: number): number {
  const pts = s.points
  ctx.lineCap = 'round'
  if (from === 0 && pts.length) {
    const q = pts[0]
    ctx.lineWidth = widthAt(q.p)
    ctx.beginPath()
    ctx.moveTo(q.x, q.y)
    ctx.lineTo(q.x, q.y)
    ctx.stroke()
  }
  for (let k = Math.max(from, 1); k < pts.length; k++) {
    const a = k >= 2 ? mid(pts[k - 2], pts[k - 1]) : pts[0]
    const c = pts[k - 1]
    const b = mid(c, pts[k])
    ctx.lineWidth = widthAt(c.p)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.quadraticCurveTo(c.x, c.y, b.x, b.y)
    ctx.stroke()
  }
  return pts.length
}

/** The last piece: a straight line from the last midpoint to the stroke's real end. */
export function drawTail(ctx: InkCtx, s: Stroke) {
  const pts = s.points
  const n = pts.length
  if (n < 2) return
  const a = mid(pts[n - 2], pts[n - 1])
  const b = pts[n - 1]
  ctx.lineCap = 'round'
  ctx.lineWidth = widthAt(b.p)
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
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
