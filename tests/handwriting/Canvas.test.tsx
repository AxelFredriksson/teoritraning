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
        setTransform: fn(), clearRect: fn(), drawImage: fn(), beginPath: fn(), moveTo: fn(), lineTo: fn(), quadraticCurveTo: fn(), closePath: fn(), fill: fn(),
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

test('fingers and palms never draw or erase, even before the pen has been used', async () => {
  const { onChange, drag } = setup()
  drag([[10, 10]], 7, 'touch')
  drag([[10, 10], [80, 40]], 8, 'touch')
  expect(onChange).not.toHaveBeenCalled()
  drag([[10, 10], [40, 10]])
  await userEvent.click(screen.getByRole('button', { name: 'Sudd' }))
  drag([[25, 0], [25, 20]], 9, 'touch')
  expect(onChange).toHaveBeenLastCalledWith(true)
})

test('the mouse still draws', () => {
  const { onChange, drag } = setup()
  drag([[10, 10], [40, 10]], 1, 'mouse')
  expect(onChange).toHaveBeenLastCalledWith(true)
})

test('fingers can pinch-zoom over the pad; the pencil never scrolls or zooms', () => {
  const { canvas } = setup()
  expect((canvas as HTMLCanvasElement).style.touchAction).toBe('pinch-zoom')
  const touchStart = (touchType: string) => {
    const ev = createEvent.touchStart(canvas, { changedTouches: [{ identifier: 1, touchType }], touches: [{ identifier: 1, touchType }] })
    fireEvent(canvas, ev)
    return ev.defaultPrevented
  }
  expect(touchStart('direct')).toBe(false)
  expect(touchStart('stylus')).toBe(true)
})

test('palm movement while the pen writes does not start a zoom', () => {
  const { canvas } = setup()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  const ev = createEvent.touchMove(canvas, { changedTouches: [{ identifier: 2, touchType: 'direct' }], touches: [{ identifier: 2, touchType: 'direct' }] })
  fireEvent(canvas, ev)
  expect(ev.defaultPrevented).toBe(true)
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  const later = createEvent.touchMove(canvas, { changedTouches: [{ identifier: 2, touchType: 'direct' }], touches: [{ identifier: 2, touchType: 'direct' }] })
  fireEvent(canvas, later)
  expect(later.defaultPrevented).toBe(false)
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

test('predicted pen points are only drawn ahead, never kept in the stroke', async () => {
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

test('export finishes a pending frame first', () => {
  const { canvas, ref } = setup()
  const ctx = inkCtx()
  flushFrames()
  ctx.fill.mockClear()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' }) // the dot waits for a frame
  expect(ctx.fill).not.toHaveBeenCalled()
  ref.current!.canvas()
  expect(ctx.fill).toHaveBeenCalled()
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
  ctx.fill.mockClear()
  act(() => {
    fireEvent(window, new Event('resize'))
  })
  expect(ctx.clearRect).not.toHaveBeenCalled()
  expect(ctx.fill).not.toHaveBeenCalled()
})

test('the height ignores the visual viewport (zoom, keyboard, collapsing toolbar)', () => {
  vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(600, 420, 100))
  vi.stubGlobal('innerHeight', 1000)
  vi.stubGlobal('visualViewport', { height: 500, addEventListener: () => {}, removeEventListener: () => {} })
  const { canvas } = setup()
  expect(canvas.parentElement!.style.height).toBe('812px')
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

test('each pen sample is drawn at once, without waiting for an animation frame', () => {
  const { canvas } = setup()
  flushFrames()
  const ctx = inkCtx()
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, pointerType: 'pen' })
  ctx.fill.mockClear()
  fireEvent.pointerMove(canvas, { clientX: 30, clientY: 12, pointerId: 1, pointerType: 'pen' })
  expect(ctx.fill).toHaveBeenCalled()
})
