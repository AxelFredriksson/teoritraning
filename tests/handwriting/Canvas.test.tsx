import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Canvas, type CanvasHandle } from '../../src/handwriting/Canvas'

const rect = (width: number, height: number, top = 0) =>
  ({ width, height, top, left: 0, right: width, bottom: top + height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect

type FakeCtx = Record<string, ReturnType<typeof vi.fn>> & { lineWidth: number; lineCap: string; strokeStyle: string }
const contexts = new Map<HTMLCanvasElement, FakeCtx>()
const getContext = vi.fn()
let frames: FrameRequestCallback[] = []
const flushFrames = () => {
  const run = frames
  frames = []
  run.forEach((cb) => cb(0))
}

beforeEach(() => {
  contexts.clear()
  frames = []
  getContext.mockReset()
  getContext.mockImplementation(function (this: HTMLCanvasElement) {
    let ctx = contexts.get(this)
    if (!ctx) {
      const fn = () => vi.fn()
      ctx = {
        setTransform: fn(), clearRect: fn(), drawImage: fn(), beginPath: fn(), moveTo: fn(), lineTo: fn(),
        stroke: fn(), arc: fn(), save: fn(), restore: fn(), rect: fn(), clip: fn(),
        lineWidth: 1, lineCap: 'butt', strokeStyle: '#000',
      } as unknown as FakeCtx
      contexts.set(this, ctx)
    }
    return ctx
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(getContext as never)
  // a laid-out pad has a size; jsdom reports 0×0 unless told otherwise
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(600, 600))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const inkCtx = () => contexts.get(screen.getByLabelText('Rityta för handskrivet svar') as HTMLCanvasElement)!

function setup() {
  const onChange = vi.fn()
  const ref = createRef<CanvasHandle>()
  render(<Canvas ref={ref} onChange={onChange} />)
  const canvas = screen.getByLabelText('Rityta för handskrivet svar')
  const drag = (pts: [number, number][], pointerId = 1, pointerType = 'pen') => {
    const [first, ...rest] = pts
    fireEvent.pointerDown(canvas, { clientX: first[0], clientY: first[1], pointerId, pointerType })
    for (const [x, y] of rest) fireEvent.pointerMove(canvas, { clientX: x, clientY: y, pointerId, pointerType })
    fireEvent.pointerUp(canvas, { pointerId, pointerType })
  }
  return { onChange, canvas, drag, ref }
}

test('a single tap leaves ink (dots are kept)', () => {
  const { onChange, drag } = setup()
  drag([[10, 10]])
  expect(onChange).toHaveBeenLastCalledWith(true)
})

test('the eraser removes ink and undo brings it back', async () => {
  const { onChange, drag } = setup()
  drag([[10, 10], [40, 10]])
  expect(onChange).toHaveBeenLastCalledWith(true)
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  expect(screen.getByRole('button', { name: 'Sudd' })).toHaveAttribute('aria-pressed', 'true')
  drag([[25, 0], [25, 20]])
  expect(onChange).toHaveBeenLastCalledWith(false)
  await userEvent.click(screen.getByRole('button', { name: 'Ångra' }))
  expect(onChange).toHaveBeenLastCalledWith(true)
})

test('moves from another pointer (a resting palm) do not join the pen stroke', async () => {
  const { onChange, canvas, drag } = setup()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  fireEvent.pointerMove(canvas, { clientX: 300, clientY: 300, pointerId: 2, pointerType: 'touch' })
  fireEvent.pointerMove(canvas, { clientX: 320, clientY: 300, pointerId: 2, pointerType: 'touch' })
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  // erasing at the pen dot clears everything, so no palm point made it into the stroke
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  drag([[10, 10]])
  expect(onChange).toHaveBeenLastCalledWith(false)
})

test('predicted pen points are ignored', async () => {
  const { onChange, canvas, drag } = setup()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  const ev = createEvent.pointerMove(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  const ahead = (x: number) => ({ clientX: x, clientY: 300, pointerId: 1, pointerType: 'pen', pressure: 0.5 })
  Object.defineProperty(ev, 'getPredictedEvents', { value: () => [ahead(300), ahead(320)] })
  fireEvent(canvas, ev)
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  drag([[10, 10]])
  expect(onChange).toHaveBeenLastCalledWith(false)
})

test('the ink canvas asks for a desynchronized context', () => {
  setup()
  expect(getContext).toHaveBeenCalledWith('2d', { desynchronized: true })
})

test('pen moves never clear or repaint the ink canvas', () => {
  const { canvas } = setup()
  const ctx = inkCtx()
  flushFrames()
  const clears = ctx.clearRect.mock.calls.length
  const images = ctx.drawImage.mock.calls.length
  fireEvent.pointerDown(canvas, { clientX: 0, clientY: 10, pointerId: 1, pointerType: 'pen' })
  for (let i = 1; i < 20; i++) {
    fireEvent.pointerMove(canvas, { clientX: i * 5, clientY: 10 + (i % 3), pointerId: 1, pointerType: 'pen' })
    flushFrames()
  }
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  flushFrames()
  expect(ctx.clearRect.mock.calls.length).toBe(clears)
  expect(ctx.drawImage.mock.calls.length).toBe(images)
  expect(ctx.stroke.mock.calls.length).toBeGreaterThanOrEqual(18)
})

test('erasing only clears the region around touched strokes', async () => {
  const { drag } = setup()
  drag([[10, 10], [20, 10], [30, 10], [40, 10]])
  drag([[10, 400], [20, 400], [30, 400], [40, 400]])
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  const ctx = inkCtx()
  ctx.clearRect.mockClear()
  drag([[25, 10]])
  flushFrames()
  const last = ctx.clearRect.mock.calls.at(-1)!
  expect(last[3]).toBeLessThan(100)
})

test('export finishes a pending frame first', () => {
  const { canvas, ref } = setup()
  const ctx = inkCtx()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  fireEvent.pointerMove(canvas, { clientX: 20, clientY: 10, pointerId: 1, pointerType: 'pen' })
  fireEvent.pointerMove(canvas, { clientX: 30, clientY: 12, pointerId: 1, pointerType: 'pen' })
  ctx.stroke.mockClear()
  ref.current!.canvas()
  expect(ctx.stroke).toHaveBeenCalled()
})

test('clear can be undone', async () => {
  const { onChange, drag } = setup()
  drag([[10, 10], [40, 10]])
  await userEvent.click(screen.getByRole('button', { name: 'Rensa' }))
  expect(onChange).toHaveBeenLastCalledWith(false)
  await userEvent.click(screen.getByRole('button', { name: 'Ångra' }))
  expect(onChange).toHaveBeenLastCalledWith(true)
})

test('a resize while the canvas is hidden (0×0) keeps the current bitmap size', () => {
  const { canvas } = setup()
  const c = canvas as HTMLCanvasElement
  c.width = 640
  c.height = 480
  vi.spyOn(c, 'getBoundingClientRect').mockReturnValue({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) })
  fireEvent(window, new Event('resize'))
  expect(c.width).toBe(640)
  expect(c.height).toBe(480)
})

test('the pad fills the screen below it and ignores scrolling', () => {
  vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(600, 420, 100))
  vi.stubGlobal('innerHeight', 1000)
  const { canvas } = setup()
  const area = canvas.parentElement!
  expect(area.style.height).toBe('812px')
  vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(600, 812, -200))
  vi.stubGlobal('scrollY', 300)
  act(() => {
    fireEvent(window, new Event('resize'))
  })
  expect(area.style.height).toBe('812px')
})

test('a resize that keeps the size does not repaint the ink', () => {
  const { drag } = setup()
  drag([[10, 10], [40, 10], [80, 12]])
  flushFrames()
  const ctx = inkCtx()
  ctx.clearRect.mockClear()
  ctx.stroke.mockClear()
  act(() => {
    fireEvent(window, new Event('resize'))
  })
  expect(ctx.clearRect).not.toHaveBeenCalled()
  expect(ctx.stroke).not.toHaveBeenCalled()
})

test('the height ignores the visual viewport (zoom, keyboard, collapsing toolbar)', () => {
  vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(600, 420, 100))
  vi.stubGlobal('innerHeight', 1000)
  vi.stubGlobal('visualViewport', { height: 500, addEventListener: () => {}, removeEventListener: () => {} })
  const { canvas } = setup()
  expect(canvas.parentElement!.style.height).toBe('812px')
})

test('writing never clears the whole overlay, only the small area of the live tip', () => {
  const { canvas } = setup()
  flushFrames()
  const overlay = canvas.parentElement!.querySelector('.pen-overlay') as HTMLCanvasElement
  fireEvent.pointerDown(canvas, { clientX: 0, clientY: 10, pointerId: 1, pointerType: 'pen' })
  for (let i = 1; i < 10; i++) {
    fireEvent.pointerMove(canvas, { clientX: i * 5, clientY: 10, pointerId: 1, pointerType: 'pen' })
    flushFrames()
  }
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  flushFrames()
  const clears = (contexts.get(overlay)?.clearRect.mock.calls ?? []) as number[][]
  expect(clears.length).toBeGreaterThan(0)
  for (const [, , w, h] of clears) expect(w * h).toBeLessThan((overlay.width * overlay.height) / 10)
})

test('the newest span is drawn at once as a tip on the overlay and removed when the pen lifts', () => {
  const { canvas } = setup()
  flushFrames()
  const overlay = canvas.parentElement!.querySelector('.pen-overlay') as HTMLCanvasElement
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  fireEvent.pointerMove(canvas, { clientX: 40, clientY: 10, pointerId: 1, pointerType: 'pen' })
  flushFrames()
  const octx = contexts.get(overlay)!
  // two samples: nothing on the ink canvas yet but the dot, the span to the pen is on the overlay
  expect(octx.lineTo).toHaveBeenLastCalledWith(40, 10)
  octx.clearRect.mockClear()
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  flushFrames()
  expect(octx.clearRect).toHaveBeenCalledTimes(1)
})

test('undo during an erase gesture is not undone again when the eraser lifts', async () => {
  const { onChange, canvas, drag } = setup()
  drag([[10, 10], [40, 10]])
  drag([[10, 200], [40, 200]])
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  fireEvent.pointerDown(canvas, { clientX: 25, clientY: 200, pointerId: 5, pointerType: 'pen' })
  await userEvent.click(screen.getByRole('button', { name: 'Ångra' })) // removes the second stroke
  fireEvent.pointerUp(canvas, { pointerId: 5, pointerType: 'pen' })
  await userEvent.click(screen.getByRole('button', { name: 'Ångra' })) // removes the first stroke
  expect(onChange).toHaveBeenLastCalledWith(false)
})

test('the erase repaint region is snapped to whole device pixels', async () => {
  const { drag } = setup()
  drag([[10.3, 10.7], [20.6, 10.2], [30.9, 10.4]])
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  const ctx = inkCtx()
  ctx.clearRect.mockClear()
  drag([[20.4, 10.5]])
  flushFrames()
  const args = ctx.clearRect.mock.calls.at(-1)! as number[]
  expect(args.every((v) => Number.isInteger(v))).toBe(true)
})

test('erasing next to a curve that swings out repaints that curve too', async () => {
  const { drag } = setup()
  // a fast turn: the spline swings out to the right of x = 60
  drag([[0, 10], [60, 10], [60, 40], [0, 42]])
  drag([[71.5, 25], [73, 25]])
  flushFrames()
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  const ctx = inkCtx()
  ctx.stroke.mockClear()
  drag([[74, 25]]) // removes only the short stroke; its repaint region reaches the curve's bulge
  flushFrames()
  expect(ctx.stroke).toHaveBeenCalled()
})
