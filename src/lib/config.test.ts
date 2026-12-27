import { describe, expect, it } from 'vitest'

import { DEFAULT_BRAND } from './brand/profile'
import { ORG, REMINDER_OFFSETS_DAYS, describeReminderSchedule } from './config'
import { ROLE_FAQ } from './faq'
import { validPublicPhone } from './tel'

describe('the public phone', () => {
  it('starts without a public number unless one is explicitly supplied', () => {
    // The actual Instructions link with overridden digits is exercised in brand/public.test.ts.
    expect(DEFAULT_BRAND.phone).toBe(ORG.phone)
    expect(DEFAULT_BRAND.phone === '' || validPublicPhone(DEFAULT_BRAND.phone)).toBe(true)
  })
})

describe('describeReminderSchedule', () => {
  it('describes the schedule the reminder job actually runs', () => {
    // This is the assertion that matters: the sentence volunteers read must
    // track REMINDER_OFFSETS_DAYS. It drifted once already.
    expect(describeReminderSchedule()).toBe(
      'a week before, two days before, and the day before',
    )
    expect([...REMINDER_OFFSETS_DAYS]).toEqual([7, 2, 1])
  })

  it('orders furthest-out first regardless of how the offsets are written', () => {
    expect(describeReminderSchedule([1, 7, 2])).toBe(
      'a week before, two days before, and the day before',
    )
  })

  it('reads naturally for one and two reminders', () => {
    expect(describeReminderSchedule([1])).toBe('the day before')
    expect(describeReminderSchedule([7, 1])).toBe('a week before and the day before')
  })

  it('handles offsets nobody has used yet', () => {
    expect(describeReminderSchedule([14])).toBe('two weeks before')
    expect(describeReminderSchedule([21])).toBe('three weeks before')
    expect(describeReminderSchedule([3])).toBe('three days before')
    // Past nine it falls back to digits rather than inventing words.
    expect(describeReminderSchedule([10])).toBe('10 days before')
  })

  it('says nothing when there are no reminders', () => {
    expect(describeReminderSchedule([])).toBe('')
  })
})

describe('the FAQ describes the same schedule the job runs', () => {
  // The My Shifts page now derives its sentence, but the FAQ answers are prose
  // written around the cadence and cannot be generated. This is the guard: if
  // the offsets change, these fail and point at the paragraphs to rewrite.
  const phrases = describeReminderSchedule()
    .split(/,| and /)
    .map((p) => p.trim())
    .filter(Boolean)

  // Only answers that actually spell the schedule out. Plenty of others mention
  // reminders in passing ("you will stop getting reminders for that shift") and
  // have no cadence to keep in step.
  const reminderAnswers = Object.entries(ROLE_FAQ).flatMap(([role, section]) =>
    section.items
      .filter((item) => item.a.includes('the day before'))
      .map((item, i) => [`${role}[${i}]`, item.a] as const),
  )

  it('finds the answers that talk about reminders', () => {
    expect(reminderAnswers.length).toBeGreaterThan(0)
  })

  it.each(reminderAnswers)('%s: mentions every reminder we actually send', (_role, answer) => {
    for (const phrase of phrases) expect(answer).toContain(phrase)
  })
})
