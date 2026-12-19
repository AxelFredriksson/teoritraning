import { expect, test } from 'vitest'
import { fitHeight } from '../../src/handwriting/fitHeight'

test('fitHeight fills the viewport below the canvas', () => {
  expect(fitHeight(200, 1000)).toBe(712)
})

test('fitHeight never goes below 420', () => {
  expect(fitHeight(800, 1000)).toBe(420)
})
