import { expect, test, vi } from 'vitest'
import { drawPieces, drawStroke, erase, makeStroke, widthAt, type InkCtx, type Point, type Stroke } from '../../src/handwriting/ink'

const line = (x0: number, x1: number, y = 0, step = 2): Stroke => {
  const points: Point[] = []
  for (let x = x0; x <= x1; x += step) points.push({ x, y, p: 0.5 })
  return makeStroke(points, true)
}
const dot = (x: number, y: number): Stroke => makeStroke([{ x, y, p: 0.5 }], true)

const fakeCtx = () =>
  ({ beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), stroke: vi.fn(), lineWidth: 1, lineCap: 'butt', strokeStyle: '#000' }) as unknown as InkCtx & {
    quadraticCurveTo: ReturnType<typeof vi.fn>
    lineTo: ReturnType<typeof vi.fn>
  }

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

test('drawPieces draws a dot then one curve per new point', () => {
  const ctx = fakeCtx()
  const s = makeStroke([{ x: 0, y: 0, p: 0.5 }, { x: 10, y: 0, p: 0.5 }, { x: 20, y: 5, p: 0.5 }], true)
  expect(drawPieces(ctx, s, 0)).toBe(3)
  expect(ctx.quadraticCurveTo).toHaveBeenCalledTimes(2)
  s.points.push({ x: 30, y: 5, p: 0.5 })
  expect(drawPieces(ctx, s, 3)).toBe(4)
  expect(ctx.quadraticCurveTo).toHaveBeenCalledTimes(3)
})

test('drawStroke ends with a straight tail to the last point', () => {
  const ctx = fakeCtx()
  drawStroke(ctx, makeStroke([{ x: 0, y: 0, p: 0.5 }, { x: 10, y: 0, p: 0.5 }, { x: 20, y: 6, p: 0.5 }], true))
  expect(ctx.lineTo).toHaveBeenLastCalledWith(20, 6)
})

test('widthAt scales with pressure', () => {
  expect(widthAt(1)).toBe(3)
  expect(widthAt(0)).toBeCloseTo(1.2)
})
