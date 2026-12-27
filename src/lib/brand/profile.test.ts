import { describe, expect, it } from 'vitest'

import { BRAND_FIELDS, DEFAULT_BRAND, parseBrandFields, resolveBrand } from './profile'

const parse = (values: Record<string, unknown>) =>
  parseBrandFields(Object.fromEntries(BRAND_FIELDS.map((field) => [field, values[field] ?? ''])))

describe('owner brand profile', () => {
  it('uses the build identity for blank fields and plain text for the display domain', () => {
    const fields = parse({ name: '  Riverside & Neighbors  ', siteDomain: 'Polls.Example.Test', state: 'or' })
    expect(fields).toMatchObject({ ok: true })
    if (!fields.ok) return
    expect(resolveBrand(fields.values)).toMatchObject({
      name: 'Riverside & Neighbors', siteDomain: 'polls.example.test', state: 'OR',
      email: DEFAULT_BRAND.email, term: DEFAULT_BRAND.term,
    })
    expect(resolveBrand(fields.values)).not.toHaveProperty('siteUrl')
  })

  it.each([
    ['siteDomain', 'https://example.test'], ['siteDomain', 'example.test:443'],
    ['siteDomain', 'a@example.test'], ['precinctLookupUrl', '//example.test'],
    ['precinctLookupUrl', 'javascript:alert(1)'], ['trainingUrl', 'https://admin@example.test'],
    ['trainingUrl', 'https://example.test\\@evil.example.test'],
    ['email', 'test@example.test?subject=oops'], ['name', 'Bad\nOrganizer'],
    ['accent', '#eeeeee'], ['darkAccent', '#161616'], ['accent', '#334455; color: red'],
    ['confirmationSubject', 'Bad\r\nHeader'], ['reminderSubject', '{{firstName}}'],
    ['confirmationBody', '{{activationUrl}}'],
  ])('rejects invalid %s: %s', (field, value) => {
    expect(parse({ [field]: value })).toMatchObject({ ok: false, field })
  })

  it('accepts an accessible pair of custom accents and editable copy', () => {
    const result = parse({ accent: '#083344', darkAccent: '#67e8f9', confirmationBody: 'Hi {{firstName}}!\n<a> is plain text.', trainingUrl: 'https://training.example.test/start' })
    expect(result).toMatchObject({ ok: true, values: { accent: '#083344', darkAccent: '#67e8f9' } })
  })
})

it('only publishes numbers supported by the dial link and allows email-only contact', async () => {
  const { telHref } = await import('../tel')
  for (const phone of ['555-0100', '99 202 555 0101', '+2 202 555 0101', '()+']) {
    expect(parseBrandFields({ phone }).ok).toBe(false)
  }
  for (const phone of ['2025550102', '+1 (202) 555-0102']) {
    const result = parseBrandFields({ phone })
    expect(result.ok && telHref(resolveBrand(result.values).phone)).toBe('tel:+12025550102')
  }
  expect(DEFAULT_BRAND.phone).toBe('')
  expect(DEFAULT_BRAND.state).toBe('')
})
