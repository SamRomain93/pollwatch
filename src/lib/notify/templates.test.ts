import { describe, expect, it, vi } from 'vitest'

import { confirmationOnTheWay } from './confirmation-copy'
import { ORG } from '@/lib/config'
import type { EmailMessage } from './email'
import {
  adminInviteEmail,
  confirmationEmail,
  confirmationFailureAlert,
  dailyDigestEmail,
  passwordResetEmail,
  promotedToPollWatcherEmail,
  reminderEmail,
  resendActivationEmail,
  shiftReleasedEmail,
} from './templates'

// Configure a nonempty test contact to catch accidental disclosure in mail.
vi.hoisted(() => vi.stubEnv('NEXT_PUBLIC_ORG_PHONE', '(202) 555-0198'))
const PHONE = ORG.phone

describe('confirmation email', () => {
  const message = confirmationEmail({
    to: 'ada@example.com',
    firstName: 'Ada',
    activationUrl: 'https://example.test/sign-in/activate?token=abc',
  })

  it('uses the configured organizer and no tracking image', () => {
    expect(message.html).toContain(ORG.name)
    expect(message.text).toContain(ORG.name)
    expect(message.html).not.toContain('<img')
  })

  it('softens the line for someone who did not mean to register', () => {
    expect(message.html).toContain('If you did not mean to register, you can set this email aside.')
    expect(message.text).toContain('If you did not mean to register, you can set this email aside.')
    expect(message.html).not.toContain('you can ignore this email')
    expect(message.text).not.toContain('you can ignore this email')
  })

  it('has no phone number and no em dash', () => {
    expect(message.html).not.toContain(PHONE)
    expect(message.text).not.toContain(PHONE)
    expect(message.html).not.toContain('tel:')
    expect(`${message.html}\n${message.text}`).not.toMatch(/[—–]/)
  })
})

describe('confirmation failure alert', () => {
  const databaseFixture = new URL('postgresql://db.example.test/training')
  databaseFixture.username = 'fixture'
  databaseFixture.password = 'not-a-real-password'
  const message = confirmationFailureAlert({
    to: 'ops@example.test',
    volunteerName: 'Ada Lovelace',
    volunteerEmail: 'ada@example.com',
    providerError: `Campaign Commander 403: Forbidden Bearer cc_secret_value ${databaseFixture.href}`,
    outstanding: 5,
  })

  it('alerts the configured organizer', () => {
    expect(message.to).toBe('ops@example.test')
    expect(message.html).toContain(ORG.name)
    expect(message.text).toContain(ORG.name)
  })

  it('drops a bearer token and does not include a phone number or an em dash', () => {
    expect(message.text).toContain('Bearer [redacted]')
    expect(message.text).toContain('[redacted]')
    expect(message.text).not.toContain('cc_secret_value')
    expect(message.text).not.toContain(databaseFixture.password)
    expect(message.text).not.toContain(databaseFixture.hostname)
    expect(message.html).not.toContain(PHONE)
    expect(message.text).not.toContain(PHONE)
    expect(`${message.html}\n${message.text}`).not.toMatch(/[—–]/)
  })
})

describe('the registration page copy when mail is still going out', () => {
  it('is the sentence volunteers see, with no phone number and no em dash', () => {
    const pending = confirmationOnTheWay(ORG)
    expect(pending).toContain(ORG.name)
    expect(pending).toContain(ORG.email)
    expect(pending).not.toMatch(/[—–]/)
    expect(pending).not.toContain(PHONE)
  })
})

describe('every other pollwatcher email', () => {
  const when = new Date('2026-11-03T12:00:00.000Z')
  const messages: EmailMessage[] = [
    reminderEmail({
      to: 'ada@example.com',
      firstName: 'Ada',
      daysUntil: 1,
      electionName: 'General Election',
      slot: 'primary',
      slotLabel: 'Poll watcher',
    locationName: 'Example Hall',
      locationAddress: '100 Fictional Way, Sample City, ZZ 00000',
      startsAt: when,
      endsAt: new Date('2026-11-03T19:00:00.000Z'),
      myShiftsUrl: 'https://example.test/my-shifts',
    }),
    passwordResetEmail({
      to: 'ada@example.com',
      firstName: 'Ada',
      username: 'ada',
      resetUrl: 'https://example.test/sign-in/reset/confirm?token=abc',
    }),
    resendActivationEmail({
      to: 'ada@example.com',
      firstName: 'Ada',
      activationUrl: 'https://example.test/sign-in/activate?token=abc',
    }),
    adminInviteEmail({
      to: 'ada@example.com',
      username: 'ada',
      role: 'captain',
      setPasswordUrl: 'https://example.test/sign-in/reset/confirm?token=abc',
    }),
    shiftReleasedEmail({
      to: 'ada@example.com',
      name: 'Ada',
    locationName: 'Example Hall',
      date: 'Tue, Nov 3',
      time: '7:00 AM – 7:00 PM',
      releasedBy: 'demo-admin',
      contactUrl: 'https://example.test/contact',
    }),
    promotedToPollWatcherEmail({
      to: 'ada@example.com',
      name: 'Ada',
    locationName: 'Example Hall',
      date: 'Tue, Nov 3',
      time: '7:00 AM – 7:00 PM',
      myShiftsUrl: 'https://example.test/my-shifts',
    }),
  ]

  it('lists the organizer email and no phone number', () => {
    for (const message of messages) {
      const body = `${message.html}\n${message.text}`
      expect(body).toContain(ORG.email)
      expect(body).not.toContain(PHONE)
      expect(body).not.toContain('tel:')
      expect(body).not.toMatch(/\(\d{3}\) \d{3}-\d{4}/)
    }
  })
})

describe('admin daily digest', () => {
  const message = dailyDigestEmail({
    to: 'ada@example.com',
    areaLabel: 'Sample City',
    registrations: [
      {
        name: 'Grace Hopper',
        city: 'Sample City',
        precinct: '101',
        email: 'grace@example.com',
        phone: '2025550101',
        servedBefore: false,
      },
    ],
    claims: [],
    openSlots: 2,
    totalSlots: 4,
    sinceLabel: 'Wed, Oct 14, 8:00 AM',
    volunteersUrl: 'https://example.test/admin/volunteers',
    coverageUrl: 'https://example.test/admin/coverage',
  })

  it('lists each new volunteer cell number and not the organizer phone', () => {
    const body = `${message.html}\n${message.text}`
    expect(body).toContain('2025550101')
    expect(body).toContain('tel:2025550101')
    expect(body).toContain('grace@example.com')
    expect(body).toContain(ORG.email)
    expect(body).not.toContain(PHONE)
  })
})
