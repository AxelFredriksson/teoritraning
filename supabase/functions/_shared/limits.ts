/** Fallbacks used when the settings table has no valid value for a limit. */
export const LIMITS = { perHour: 60, perDay: 300, imagesPerDay: 80, textChars: 4000, imageBytes: 1_500_000 } as const

export type Limits = { perHour: number; perDay: number; imagesPerDay: number; textChars: number; imageBytes: number }

/** Settings keys an admin can change in the app; sizes stay fixed in code. */
export const LIMIT_KEYS = { perHour: 'limit_per_hour', perDay: 'limit_per_day', imagesPerDay: 'limit_images_per_day' } as const

const positiveInt = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

/** Count limits from the settings table, falling back per key to LIMITS. */
export function resolveLimits(settings: Record<string, unknown>): Limits {
  return {
    ...LIMITS,
    perHour: positiveInt(settings[LIMIT_KEYS.perHour]) ?? LIMITS.perHour,
    perDay: positiveInt(settings[LIMIT_KEYS.perDay]) ?? LIMITS.perDay,
    imagesPerDay: positiveInt(settings[LIMIT_KEYS.imagesPerDay]) ?? LIMITS.imagesPerDay,
  }
}

export type LimitResult = { ok: true } | { ok: false; reason: 'hour' | 'day' | 'image_day' | 'too_large' }

export function checkLimits(
  counts: { hour: number; day: number; imageDay: number },
  kind: 'text' | 'image',
  size: { chars?: number; bytes?: number },
  limits: Limits = LIMITS,
): LimitResult {
  if ((size.chars ?? 0) > limits.textChars || (size.bytes ?? 0) > limits.imageBytes) return { ok: false, reason: 'too_large' }
  if (counts.hour >= limits.perHour) return { ok: false, reason: 'hour' }
  if (counts.day >= limits.perDay) return { ok: false, reason: 'day' }
  if (kind === 'image' && counts.imageDay >= limits.imagesPerDay) return { ok: false, reason: 'image_day' }
  return { ok: true }
}
