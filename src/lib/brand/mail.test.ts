import { beforeEach, expect, it, vi } from 'vitest'

import { confirmationEmail, confirmationFailureAlert, reminderEmail, resendActivationEmail } from '@/lib/notify/templates'
import { brandMessage } from './mail'
import { DEFAULT_BRAND, type BrandProfile } from './profile'

const latest = vi.hoisted(() => ({ profile: vi.fn() }))
vi.mock('./index', () => ({ getBrandProfile: latest.profile }))

const activate = 'https://trusted.example.test/sign-in/activate?token=123&origin=test'
const shifts = 'https://trusted.example.test/my-shifts'
const activation = { to: 'person@example.test', firstName: '<Ada>', activationUrl: activate }
const profile: BrandProfile = {
  ...DEFAULT_BRAND,
  name: 'Riverside & Neighbors', email: 'help@neighbor.example.test', siteDomain: 'display.example.test',
  term: 'election observer', confirmationSubject: 'Welcome to {{organization}}',
  confirmationBody: 'Thank you, {{firstName}}! <img src=x>\nSee you soon.',
  reminderSubject: 'Observer schedule', reminderBody: 'Bring water, {{firstName}}.',
}

beforeEach(() => latest.profile.mockResolvedValue(profile))

it('uses current confirmation wording without giving the owner control over the activation link', async () => {
  const sent = await brandMessage(confirmationEmail(activation))
  expect(sent.subject).toBe('Welcome to Riverside & Neighbors')
  expect(sent.text).toContain('Thank you, <Ada>! <img src=x>')
  expect(sent.text).not.toContain('Thanks for volunteering')
  expect(sent.html).toContain('&lt;img src=x&gt;')
  expect(sent.html).toContain('Riverside &amp; Neighbors')
  expect(sent.html).toContain('mailto:help@neighbor.example.test')
  expect(sent.html).toContain(activate.replace('&', '&amp;'))
  expect(sent.text).toContain(activate)
  expect(sent.text).toContain('choose a username and password')
  expect(sent.text).toContain('expires in 7 days')
  expect(sent.text).not.toContain('display.example.test')
})

it('applies branding to resend activation without losing the original link or account context', async () => {
  const sent = await brandMessage(resendActivationEmail(activation))
  expect(sent.text).toContain('Riverside & Neighbors')
  expect(sent.text).toContain('there is nothing to reset yet')
  expect(sent.text).toContain(activate)
})

it('uses current reminder wording but retains the backup warning and every shift identifier', async () => {
  const sent = await brandMessage(reminderEmail({
    to: 'person@example.test', firstName: '<Ada>', daysUntil: 1,
    electionName: 'Fictional General', slot: 'backup', slotLabel: 'Backup',
    locationName: 'Civic hall', locationAddress: '40 Example Rd',
    startsAt: new Date('2026-11-03T14:00:00Z'), endsAt: new Date('2026-11-03T18:00:00Z'),
    myShiftsUrl: shifts,
  }))
  expect(sent.subject).toMatch(/^\[Backup\] Observer schedule: .*2026/)
  expect(sent.text).toContain('Bring water, <Ada>.')
  expect(sent.html).toContain('Bring water, &lt;Ada&gt;.')
  for (const value of ['Fictional General', 'Civic hall', '40 Example Rd', 'Do not attend', '2026', shifts]) {
    expect(sent.text).toContain(value)
    expect(sent.html).toContain(value)
  }
})

it('escapes role names inside the default primary reminder body', async () => {
  latest.profile.mockResolvedValueOnce({ ...profile, term: '<img src=x>', reminderBody: '' })
  const sent = await brandMessage(reminderEmail({
    to: 'person@example.test', firstName: 'Ada', daysUntil: 2,
    electionName: 'Fictional General', slot: 'primary', slotLabel: 'Poll watcher',
    locationName: 'Civic hall', locationAddress: '40 Example Rd',
    startsAt: new Date('2026-11-03T14:00:00Z'), endsAt: new Date('2026-11-03T18:00:00Z'),
    myShiftsUrl: shifts,
  }))
  expect(sent.text).toContain('your <img src=x> shift')
  expect(sent.html).toContain('your &lt;img src=x&gt; shift')
  expect(sent.html).not.toContain('<img')
})

it('does not change the trusted recipient of private operator alerts', async () => {
  const prepared = confirmationFailureAlert({ to: 'ops@example.test', volunteerName: 'Ada', volunteerEmail: 'ada@example.test', providerError: 'temporary error', outstanding: 1 })
  const sent = await brandMessage(prepared)
  expect(sent.to).toBe('ops@example.test')
  expect(sent.text).toContain(profile.email)
})

it('does not retain process-wide brand and ignores unclassified messages', async () => {
  const prepared = confirmationEmail(activation)
  expect((await brandMessage(prepared)).text).toContain(profile.name)
  latest.profile.mockRejectedValueOnce(new Error('unavailable'))
  expect(await brandMessage(prepared)).toBe(prepared)
  const raw = { to: 'person@example.test', subject: 'Raw', text: 'Original', html: '<p>Original</p>' }
  expect(await brandMessage(raw)).toBe(raw)
  expect(latest.profile).toHaveBeenCalledTimes(2)
})
