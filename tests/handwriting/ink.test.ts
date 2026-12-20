import { expect, test, vi } from 'vitest'
import { drawPieces, drawStroke, drawTail, erase, makeStroke, tailBox, widthAt, type InkCtx, type Point, type Stroke } from '../../src/handwriting/ink'

const line = (x0: number, x1: number, y = 0, step = 2): Stroke => {
  const points: Point[] = []
  for (let x = x0; x <= x1; x += step) points.push({ x, y, p: 0.5 })
  return makeStroke(points, true)
}
const dot = (x: number, y: number): Stroke => makeStroke([{ x, y, p: 0.5 }], true)

/** Records every drawn segment (from, to, width at the time of stroke()); one path may hold many. */
function fakeCtx() {
  const segs: { from: [number, number]; to: [number, number]; w: number }[] = []
  let path: [number, number][][] = []
  const ctx = {
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    beginPath: vi.fn(() => (path = [])),
    moveTo: vi.fn((x: number, y: number) => path.push([[x, y]])),
    lineTo: vi.fn((x: number, y: number) => path.at(-1)!.push([x, y])),
    stroke: vi.fn(function (this: { lineWidth: number }) {
      for (const sub of path) for (let i = 1; i < sub.length; i++) segs.push({ from: sub[i - 1], to: sub[i], w: this.lineWidth })
    }),
  }
  return { ctx: ctx as unknown as InkCtx, segs }
}
const pt = (x: number, y: number, p = 0.5): Point => ({ x, y, p })
const near = (a: [number, number], b: Point) => Math.hypot(a[0] - b.x, a[1] - b.y) < 1e-6

test('makeStroke computes the bounding box', () => {
  expect(makeStroke([{ x: 5, y: 9, p: 0.5 }, { x: 1, y: 2, p: 0.5 }], true).box).toEqual({ x0: 1, y0: 2, x1: 5, y1: 9 })
})

test('returns null when the eraser touches nothing', () => {
  expect(erase([line(0, 100)], { x: 50, y: 40 }, { x: 60, y: 40 }, 10)).toBeNull()
})

test('erasing the middle of a line splits it in two', () => {
  const out = erase([line(0, 100)], { x: 50, y: 0 }, { x: 50, y: 0 }, 5)!.strokes
  expect(out).toHaveLength(2)
  expect(Math.max(...out[0].points.map((q) => q.x))).toBeLessThan(45)
  expect(Math.min(...out[1].points.map((q) => q.x))).toBeGreaterThan(55)
  expect(out[1].box.x0).toBeGreaterThan(55)
})

test('a dot can be erased', () => {
  expect(erase([dot(10, 10)], { x: 12, y: 11 }, { x: 12, y: 11 }, 5)!.strokes).toEqual([])
})

test('the eraser sweeps the whole path between two samples', () => {
  expect(erase([dot(50, 0)], { x: 0, y: 0 }, { x: 100, y: 0 }, 3)!.strokes).toEqual([])
})

test('cuts a sparse segment that passes under the eraser without a point nearby', () => {
  const sparse = makeStroke([{ x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }], true)
  // both endpoints survive but alone they are specks, so the stroke disappears
  expect(erase([sparse], { x: 50, y: -2 }, { x: 50, y: 2 }, 3)!.strokes).toEqual([])
})

test('erase skips strokes far from the eraser and keeps them by reference', () => {
  const far = line(0, 100, 500)
  const out = erase([far, line(0, 100)], { x: 50, y: 0 }, { x: 50, y: 0 }, 5)!
  expect(out.strokes[0]).toBe(far)
})

test('erase never reads the points of a stroke outside its reach', () => {
  const far = line(0, 100, 500)
  const points = new Proxy(far.points, {
    get(t, k) {
      if (k !== 'length' && typeof k === 'string' && /^\d+$/.test(k)) throw new Error('read a far point')
      return Reflect.get(t, k)
    },
  })
  expect(() => erase([{ ...far, points }, line(0, 100)], { x: 50, y: 0 }, { x: 50, y: 0 }, 5)).not.toThrow()
})

test('erase reports the old box of touched strokes as dirty', () => {
  expect(erase([line(0, 100)], { x: 50, y: 0 }, { x: 50, y: 0 }, 5)!.dirty).toEqual({ x0: 0, y0: 0, x1: 100, y1: 0 })
})

test('the curve passes through every sampled point', () => {
  const { ctx, segs } = fakeCtx()
  const s = makeStroke([pt(0, 0), pt(30, 5), pt(55, 30), pt(60, 60), pt(40, 85)], true)
  drawStroke(ctx, s)
  for (const q of s.points.slice(1, -1)) expect(segs.some((g) => near(g.to, q))).toBe(true)
  expect(near(segs.at(-1)!.to, s.points.at(-1)!)).toBe(true)
})

test('a long gap between samples is drawn as short sub-segments', () => {
  const { ctx, segs } = fakeCtx()
  drawStroke(ctx, makeStroke([pt(0, 0), pt(40, 0), pt(80, 30)], true))
  const lines = segs.filter((g) => g.from[0] !== g.to[0] || g.from[1] !== g.to[1])
  expect(Math.max(...lines.map((g) => Math.hypot(g.to[0] - g.from[0], g.to[1] - g.from[1])))).toBeLessThanOrEqual(2.5)
})

test('the width changes gradually between samples instead of jumping', () => {
  const { ctx, segs } = fakeCtx()
  drawStroke(ctx, makeStroke([pt(0, 0, 0), pt(30, 0, 1), pt(60, 0, 0)], true))
  const ws = segs.map((g) => g.w)
  let jump = 0
  for (let i = 1; i < ws.length; i++) jump = Math.max(jump, Math.abs(ws[i] - ws[i - 1]))
  expect(jump).toBeLessThan(0.3)
})

test('drawPieces only draws what the new point made possible', () => {
  const { ctx, segs } = fakeCtx()
  const s = makeStroke([pt(0, 0), pt(10, 0), pt(20, 5)], true)
  expect(drawPieces(ctx, s, 0)).toBe(3)
  const before = segs.length
  s.points.push(pt(30, 5))
  expect(drawPieces(ctx, s, 3)).toBe(4)
  const added = segs.slice(before)
  expect(added.length).toBeGreaterThan(0)
  // the new piece runs between the two previous samples and nowhere else
  expect(near(added[0].from, s.points[1])).toBe(true)
  expect(near(added.at(-1)!.to, s.points[2])).toBe(true)
})

test('drawStroke ends exactly at the last point', () => {
  const { ctx, segs } = fakeCtx()
  drawStroke(ctx, makeStroke([pt(0, 0), pt(10, 0), pt(20, 6)], true))
  expect(near(segs.at(-1)!.to, pt(20, 6))).toBe(true)
})

test('a single point is drawn as a dot', () => {
  const { ctx, segs } = fakeCtx()
  drawStroke(ctx, dot(10, 10))
  expect(segs).toHaveLength(1)
  expect(near(segs[0].to, pt(10, 10))).toBe(true)
})

test('widthAt scales with pressure', () => {
  expect(widthAt(1)).toBe(3)
  expect(widthAt(0)).toBeCloseTo(1.2)
})

test("a stroke's box holds all of its curve, also where the spline bulges past the points", () => {
  const { ctx, segs } = fakeCtx()
  // a long span into a sharp turn: the spline swings out beyond x = 40
  const s = makeStroke([pt(0, 0), pt(40, 0), pt(41, 6), pt(0, 8), pt(40, 14)], true)
  drawStroke(ctx, s)
  const out = Math.max(...segs.flatMap((g) => [g.from, g.to]).map(([x, y]) => Math.max(s.box.x0 - x, x - s.box.x1, s.box.y0 - y, y - s.box.y1)))
  expect(out).toBeLessThanOrEqual(1e-9)
})

test('a span of even width is drawn with a single stroke() call', () => {
  const { ctx } = fakeCtx()
  drawStroke(ctx, makeStroke([pt(0, 0), pt(40, 0), pt(80, 30), pt(120, 30)], true))
  // a dot plus one call per span
  expect((ctx.stroke as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(4)
})

test('tailBox holds the tail drawn by drawTail', () => {
  const { ctx, segs } = fakeCtx()
  const s = makeStroke([pt(0, 0), pt(40, 0), pt(41, 6), pt(0, 8)], true)
  drawTail(ctx, s)
  const b = tailBox(s)!
  for (const g of segs) for (const [x, y] of [g.from, g.to]) {
    expect(x).toBeGreaterThanOrEqual(b.x0 - 1e-9)
    expect(x).toBeLessThanOrEqual(b.x1 + 1e-9)
    expect(y).toBeGreaterThanOrEqual(b.y0 - 1e-9)
    expect(y).toBeLessThanOrEqual(b.y1 + 1e-9)
  }
  expect(tailBox(dot(1, 1))).toBeNull()
})
