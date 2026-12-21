import { beforeEach, expect, test, vi } from 'vitest'
import { createApi, GradeLimitError, gradeErrorMessage } from '../../src/data/api'

type Res = { data?: unknown; error: { message: string } | null }

function fakeClient(opts: { upsertError?: boolean; failFirst?: number; invoke?: (name: string, o: { timeout?: number }) => Promise<unknown> } = {}) {
  const calls: { table: string; op: string; payload: unknown; opts?: unknown }[] = []
  let failures = opts.failFirst ?? 0
  const from = (table: string) => {
    const res = (op: string, payload?: unknown, o?: unknown): Res => {
      calls.push({ table, op, payload, opts: o })
      if (failures > 0) { failures--; return { data: null, error: { message: 'network' } } }
      return { data: null, error: opts.upsertError && op !== 'select' ? { message: 'network' } : null }
    }
    return {
      upsert: (p: unknown, o?: unknown) => Promise.resolve(res('upsert', p, o)),
      insert: (p: unknown) => Promise.resolve(res('insert', p)),
    }
  }
  const functions = { invoke: opts.invoke ?? (async () => ({ data: null, error: null })) }
  const rpc = async (fn: string, args: unknown) => {
    calls.push({ table: 'rpc:' + fn, op: 'rpc', payload: args })
    return { data: null, error: null }
  }
  return { client: { from, functions, rpc, auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }, calls }
}

const review = {
  cardId: 'c1',
  verdict: 'correct' as const,
  source: 'mc' as const,
  state: { fsrs: {}, due: '2026-10-25T00:00:00Z' },
  stats: { points: 10, streak: 1, lastActive: '2026-10-24' },
}

beforeEach(() => localStorage.clear())

test('saveReview queues to pendingReviews when upsert rejects', async () => {
  const { client } = fakeClient({ upsertError: true })
  const api = createApi(client as never)
  await expect(api.saveReview(review)).resolves.toBeUndefined()
  expect(JSON.parse(localStorage.getItem('pendingReviews')!)).toHaveLength(1)
})

test('saveReview writes card_state, review_log and user_stats', async () => {
  const { client, calls } = fakeClient()
  await createApi(client as never).saveReview(review)
  expect(calls.map((c) => c.table).sort()).toEqual(['card_state', 'review_log', 'user_stats'])
  expect(localStorage.getItem('pendingReviews')).toBeNull()
})

test('flushPending replays queued reviews and clears queue', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([review, { ...review, cardId: 'c2' }]))
  const { client, calls } = fakeClient()
  const n = await createApi(client as never).flushPending()
  expect(n).toBe(2)
  expect(calls.filter((c) => c.table === 'review_log')).toHaveLength(2)
  expect(JSON.parse(localStorage.getItem('pendingReviews') ?? '[]')).toHaveLength(0)
})

test('flushPending keeps reviews that fail again', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([review]))
  const { client } = fakeClient({ upsertError: true })
  expect(await createApi(client as never).flushPending()).toBe(0)
  expect(JSON.parse(localStorage.getItem('pendingReviews')!)).toHaveLength(1)
  vi.restoreAllMocks()
})

test('a later review never lands before an earlier queued one', async () => {
  // first write attempt fails (3 table calls), everything after succeeds
  const { client, calls } = fakeClient({ failFirst: 3 })
  const api = createApi(client as never)
  await api.saveReview({ ...review, cardId: 'A', stats: { ...review.stats, points: 10 } })
  await api.saveReview({ ...review, cardId: 'B', stats: { ...review.stats, points: 20 } })
  const statsWrites = calls.filter((c) => c.table === 'user_stats').map((c) => (c.payload as { points: number }).points)
  expect(statsWrites[statsWrites.length - 1]).toBe(20)
  const states = calls.filter((c) => c.table === 'card_state').map((c) => (c.payload as { card_id: string }).card_id)
  expect(states.lastIndexOf('A')).toBeLessThan(states.lastIndexOf('B'))
  expect(localStorage.getItem('pendingReviews')).toBeNull()
})

test('review_log writes are idempotent via client id', async () => {
  const { client, calls } = fakeClient()
  await createApi(client as never).saveReview(review)
  const log = calls.find((c) => c.table === 'review_log')!
  expect(log.op).toBe('upsert')
  expect((log.payload as { client_id: string }).client_id).toMatch(/[0-9a-f-]{36}/)
  expect(log.opts).toEqual({ onConflict: 'client_id', ignoreDuplicates: true })
})

test('gradeOpen passes a timeout to invoke', async () => {
  const invoke = vi.fn(async () => ({ data: { verdict: 'correct', feedback: '', missing: [] }, error: null }))
  const { client } = fakeClient({ invoke })
  await createApi(client as never).gradeOpen('c1', { text: 'x' })
  expect(invoke).toHaveBeenCalledWith('grade', expect.objectContaining({ timeout: 30000 }))
})

test('gradeOpen turns a 429 into a GradeLimitError with the reason', async () => {
  const context = new Response(JSON.stringify({ error: 'image_day' }), { status: 429 })
  const invoke = vi.fn(async () => ({ data: null, error: Object.assign(new Error('non-2xx'), { context }) }))
  const { client } = fakeClient({ invoke })
  const err = await createApi(client as never).gradeOpen('c1', { imageBase64: 'x' }).catch((e) => e)
  expect(err).toBeInstanceOf(GradeLimitError)
  expect(err.reason).toBe('image_day')
  expect(gradeErrorMessage(err, 'x')).toMatch(/handskrift/)
})

test('gradeOpen passes other errors through and gradeErrorMessage falls back', async () => {
  const context = new Response(JSON.stringify({ error: 'provider error' }), { status: 502 })
  const original = Object.assign(new Error('non-2xx'), { context })
  const { client } = fakeClient({ invoke: async () => ({ data: null, error: original }) })
  const err = await createApi(client as never).gradeOpen('c1', { text: 'x' }).catch((e) => e)
  expect(err).toBe(original)
  expect(gradeErrorMessage(err, 'fallback')).toBe('fallback')
})

test('a review queued during a failing flush is kept', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([review]))
  const { client } = fakeClient({ upsertError: true })
  const api = createApi(client as never)
  await Promise.all([api.flushPending(), api.saveReview({ ...review, cardId: 'late' })])
  const ids = JSON.parse(localStorage.getItem('pendingReviews')!).map((r: { cardId: string }) => r.cardId)
  expect(ids).toEqual(['c1', 'late'])
})

test('resetCourse calls the reset rpc and drops queued reviews for that course', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([{ ...review, cardId: 'in-course' }, { ...review, cardId: 'other' }]))
  const { client, calls } = fakeClient({ upsertError: true })
  await createApi(client as never).resetCourse('TATA77', ['in-course'])
  expect(calls).toContainEqual(expect.objectContaining({ table: 'rpc:reset_course_progress', payload: { p_course: 'TATA77' } }))
  const left = JSON.parse(localStorage.getItem('pendingReviews')!).map((r: { cardId: string }) => r.cardId)
  expect(left).toEqual(['other'])
})

test('resetLecture calls the lecture reset rpc and drops queued reviews for that lecture', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([{ ...review, cardId: 'in-lecture' }, { ...review, cardId: 'other' }]))
  const { client, calls } = fakeClient({ upsertError: true })
  await createApi(client as never).resetLecture('TATA77', 4, ['in-lecture'])
  expect(calls).toContainEqual(expect.objectContaining({ table: 'rpc:reset_lecture_progress', payload: { p_course: 'TATA77', p_lecture: 4 } }))
  const left = JSON.parse(localStorage.getItem('pendingReviews')!).map((r: { cardId: string }) => r.cardId)
  expect(left).toEqual(['other'])
})

test('saveReview stores the verdict as last_verdict in card_state', async () => {
  const { client, calls } = fakeClient()
  await createApi(client as never).saveReview({ ...review, verdict: 'partial' })
  expect(calls.find((c) => c.table === 'card_state')!.payload).toEqual(expect.objectContaining({ last_verdict: 'partial' }))
})

test('loadCourse maps last_verdict to lastVerdict', async () => {
  const rows: Record<string, unknown> = {
    concepts: [], cards: [], user_stats: null,
    card_state: [{ card_id: 'c1', fsrs: {}, due: '2026-10-25T00:00:00Z', last_verdict: 'incorrect' }],
  }
  const selected: Record<string, string> = {}
  const query = (table: string) => {
    const q = { eq: () => q, order: () => q, range: () => q, maybeSingle: () => q, then: (ok: (r: Res) => void) => ok({ data: rows[table], error: null }) }
    return q
  }
  const client = {
    from: (table: string) => ({ select: (cols: string) => { selected[table] = cols; return query(table) } }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  }
  const d = await createApi(client as never).loadCourse('TATA77')
  expect(selected.card_state).toContain('last_verdict')
  expect(d.states.get('c1')?.lastVerdict).toBe('incorrect')
})

test('loadCourse fetches every card past the 1000-row cap, page by page', async () => {
  const MAX = 1000 // Supabase's default max rows per request
  const all: Record<string, unknown[]> = {
    concepts: [{ id: 'k1' }],
    cards: Array.from({ length: 2345 }, (_, i) => ({ id: `c${String(i).padStart(4, '0')}` })),
    card_state: Array.from({ length: 1001 }, (_, i) => ({ card_id: `c${String(i).padStart(4, '0')}`, fsrs: {}, due: '2026-10-25T00:00:00Z' })),
  }
  const query = (table: string) => {
    let from = 0, to = Infinity
    const q = {
      eq: () => q, order: () => q, maybeSingle: () => q,
      range: (a: number, b: number) => { from = a; to = b; return q },
      then: (ok: (r: Res) => void) => {
        if (table === 'user_stats') return ok({ data: null, error: null })
        const rows = all[table].slice(from, Math.min(to + 1, from + MAX))
        ok({ data: rows, error: null })
      },
    }
    return q
  }
  const client = {
    from: (table: string) => ({ select: () => query(table) }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  }
  const d = await createApi(client as never).loadCourse('TPPE29')
  expect(d.cards).toHaveLength(2345)
  expect(new Set(d.cards.map((c) => c.id)).size).toBe(2345)
  expect(d.states.size).toBe(1001)
  expect(d.concepts).toHaveLength(1)
})

test('resetConcept calls the concept reset rpc and drops queued reviews for that concept', async () => {
  localStorage.setItem('pendingReviews', JSON.stringify([{ ...review, cardId: 'in-concept' }, { ...review, cardId: 'other' }]))
  const { client, calls } = fakeClient({ upsertError: true })
  await createApi(client as never).resetConcept('k1', ['in-concept'])
  expect(calls).toContainEqual(expect.objectContaining({ table: 'rpc:reset_concept_progress', payload: { p_concept: 'k1' } }))
  const left = JSON.parse(localStorage.getItem('pendingReviews')!).map((r: { cardId: string }) => r.cardId)
  expect(left).toEqual(['other'])
})
