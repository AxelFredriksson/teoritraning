import { describe, expect, it } from 'vitest'
import { areaLong, areaShort, BEGREPP_AREA } from '../../src/lib/areas'
import { ConceptSchema } from '../../src/bank/schema'

describe('areas', () => {
  it('labels area 0 as Begrepp and lectures as F<n>', () => {
    expect(areaShort(BEGREPP_AREA)).toBe('Begrepp')
    expect(areaLong(BEGREPP_AREA)).toBe('Begrepp')
    expect(areaShort(4)).toBe('F4')
    expect(areaLong(4)).toBe('Föreläsning 4')
  })

  it('accepts lecture 0 in the bank schema but not negative lectures', () => {
    const k = { id: 'x-0-a', kind: 'begrepp', title: 'A', statementMd: 'a', sourceRef: 's', cards: [
      { id: 'x-0-a-content-1', type: 'content', answerMode: 'open', promptMd: 'p', referenceAnswerMd: 'r', rubricMd: 'r', sourceRef: 's' },
    ] }
    expect(ConceptSchema.safeParse({ ...k, lecture: 0 }).success).toBe(true)
    expect(ConceptSchema.safeParse({ ...k, lecture: -1 }).success).toBe(false)
  })
})
