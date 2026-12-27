import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importConfirm, importPreview } from '@/app/admin/crew/actions'
import { completeRegistration, saveEmailPreference } from '@/app/availability/actions'
import { adminAudit, elections, siteContent, users, volunteers } from '@/lib/db/schema'
import { createDraft, POLICY_CHANGED, type Policy } from '@/lib/policy/model'
import { CSV_HEADER } from './imports'
import { invitationReceipt } from './invite-permission'

const db = vi.hoisted(() => ({ select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn() }))
const mocks = vi.hoisted(() => ({ admin: vi.fn(), self: vi.fn(), election: vi.fn() }))
vi.mock('@/lib/db', () => ({ db }))
vi.mock('@/lib/crew/access', () => ({ countyCrewAccess: mocks.admin, ownCrewAccess: mocks.self }))
vi.mock('@/lib/queries/elections', () => ({ nextElection: mocks.election }))
vi.mock('@/lib/crew/invitations', () => ({}))
vi.mock('@/lib/crew/crew-mutations', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const revision = '065ac89e-8fe3-4f2e-9c99-9ad615353df3'
const anotherRevision = '8d75db97-f533-4feb-833a-ed884e837b43'
const receiptId = 'de8eb616-4b72-4ddb-bd7f-6b3e3bf38d8a'
const electionId = 'ac83a83e-86c4-4e98-baee-36c7ac180040'
const owner = { userId: 'owner', role: 'owner', username: 'organizer' }
const actor = { userId: 'login', role: 'volunteer', volunteerId: 'mine', email: 'existing@example.test' }
const importedAt = '2020-01-02T00:00:00Z'
const importedText = 'I agree to email election invitations from Example Organizer.'
const csv = `${CSV_HEADER}\nTaylor,Example,existing@example.test,${importedAt},${importedText}`
const form = (data: Record<string, string>) => {
  const result = new FormData()
  for (const [key, value] of Object.entries(data)) result.set(key, value)
  return result
}
const registration = (changes: Record<string, string> = {}) => form({ policyRevision: revision, electionId,
  firstName: 'Taylor', lastName: 'Example', email: actor.email, consent: 'on', confirmedEligibility: 'on', ...changes })
const confirmation = (overrides: Record<string, string> = {}) => form({ receipt: receiptId,
  source: Buffer.from(csv).toString('base64'), attested: 'on', policyRevision: revision, ...overrides })
let policy: Policy
let lockedPolicy: Policy
let person: { email: string; emailConfirmedAt: Date | null; confirmedEligibility: boolean; answers: Record<string, string> }
let lockedAccount: { role: string; username: string; id: string } | null
let lockedElection: boolean
let receipt: { createdAt: Date; actorUserId: string; detail: unknown } | undefined
let consumed: boolean
let collisions: string[]
let writes: { table: unknown; values: Record<string, unknown> }[]
let reads: { table: unknown; sql: string; params: unknown[]; lock?: string }[]
const dialect = new PgDialect()

async function preview() {
  const upload = form({ policyRevision: revision })
  upload.set('file', new File([csv], 'synthetic.csv', { type: 'text/csv' }))
  return importPreview({}, upload)
}

beforeEach(() => {
  vi.resetAllMocks()
  policy = { ...createDraft(), revision, reviewed: true, registrationOpen: true,
    jurisdiction: 'Example jurisdiction', contactEmail: 'crew@example.test', eligibilityText: 'I meet the eligibility requirements.',
    registrationConsent: 'I agree to register with Example Organizer.', privacyNotice: 'Example privacy notice.', terms: 'Example terms.' }
  lockedPolicy = policy
  lockedElection = true
  receipt = undefined
  consumed = false
  collisions = []
  person = { email: actor.email, emailConfirmedAt: new Date(), confirmedEligibility: false, answers: {} }
  lockedAccount = { role: 'owner', username: owner.username, id: owner.userId }
  writes = []
  reads = []
  mocks.admin.mockResolvedValue({ user: owner })
  mocks.self.mockResolvedValue(actor)
  mocks.election.mockResolvedValue({ id: electionId })
  const select = (inTransaction: boolean) => ({ from: (table: unknown) => ({ where: (filter: SQL) => {
    const query = dialect.sqlToQuery(filter)
    const read = { table, ...query, lock: undefined as string | undefined }
    reads.push(read)
    const result = () => {
      if (table === siteContent) return [{ value: JSON.stringify(inTransaction ? lockedPolicy : policy) }]
      if (table === elections) return lockedElection ? [{ id: electionId }] : []
      if (table === volunteers) return read.lock ? [person] : collisions.map(email => ({ email }))
      if (table === users) {
        if (!read.lock) return []
        if (query.params.includes(actor.userId)) return query.params.includes(actor.volunteerId) && query.params.includes('volunteer') &&
          lockedAccount?.role === 'volunteer' && lockedAccount.id === actor.userId ? [lockedAccount] : []
        return lockedAccount ? [lockedAccount] : []
      }
      if (table === adminAudit) {
        if (query.params.includes('crew.import.confirm')) return consumed ? [{ id: 'consumed' }] : []
        return receipt && query.params.includes(receipt.actorUserId) ? [receipt] : []
      }
      throw new Error(`Unexpected fixture query: ${query.sql}`)
    }
    return { for: (lock: string) => { read.lock = lock; return result() }, limit: result, then: (resolve: (rows: unknown[]) => unknown) => resolve(result()) }
  } }) })
  db.select.mockImplementation(() => select(false))
  db.insert.mockImplementation((table: unknown) => ({ values: (values: Record<string, unknown>) => {
    writes.push({ table, values })
    if (values.action === 'crew.import.preview') receipt = { createdAt: new Date(), actorUserId: String(values.actorUserId), detail: values.detail }
    if (values.action === 'crew.import.confirm') consumed = true
    return { returning: () => [{ id: receiptId }], onConflictDoNothing: () => ({ returning: () => [{ id: actor.volunteerId }] }) }
  } }))
  db.update.mockImplementation((table: unknown) => ({ set: (values: Record<string, unknown>) => ({ where: () => {
    writes.push({ table, values })
    if (table === volunteers) person = { ...person, ...values }
  } }) }))
  db.transaction.mockImplementation(async callback => callback({ ...db, select: () => select(true), execute: async () => ({ rows: [] }) }))
})

describe('consented contact import', () => {
  it('records a policy-bound invitation receipt, not a registration, even under a policy with required intake questions', async () => {
    policy.fields.birthdate = 'required'
    policy.questions = [{ id: 'review', label: 'Have you reviewed the rules?', mode: 'required', kind: 'attest' }]
    expect(await preview()).toMatchObject({ receipt: receiptId })
    expect(receipt?.detail).toMatchObject({ revision })
    expect(await importConfirm({}, confirmation())).toHaveProperty('message')
    const inserted = writes.find(w => w.table === volunteers)?.values
    expect(inserted).toMatchObject({ firstName: 'Taylor', lastName: 'Example', email: actor.email })
    for (const field of ['confirmedEligibility', 'confirmedResidentVoter', 'consentAt', 'consentText', 'emailConfirmedAt', 'smsConsentAt', 'birthdate', 'street']) {
      expect(inserted).not.toHaveProperty(field)
    }
    expect(invitationReceipt({ email: actor.email, answers: inserted?.answers as Record<string, string> })).toEqual({
      inviteOptIn: true, consentAt: new Date(importedAt), consentText: importedText,
    })
    expect(invitationReceipt({ email: 'new@example.test', answers: inserted?.answers as Record<string, string> }).inviteOptIn).toBe(false)
    expect(reads.some(r => r.table === users && r.lock === 'share' && r.sql.includes('"is_active"') && r.params.includes(owner.userId))).toBe(true)
    expect(reads.some(r => r.table === adminAudit && r.lock === 'update' && r.params.includes(owner.userId) && r.params.includes(receiptId))).toBe(true)
    expect(await importConfirm({}, confirmation())).toHaveProperty('error')
    expect(writes.filter(w => w.table === volunteers)).toHaveLength(1)
  })

  it.each(['stale', 'rebound', 'closed', 'demoted', 'inactive', 'other actor', 'changed CSV', 'expired'])('refuses a %s confirmation without consuming the receipt', async reason => {
    expect(await preview()).toHaveProperty('receipt', receiptId)
    let input = confirmation()
    if (reason === 'stale' || reason === 'rebound') lockedPolicy = { ...policy, revision: anotherRevision }
    if (reason === 'rebound') input = confirmation({ policyRevision: anotherRevision })
    if (reason === 'closed') lockedPolicy = { ...policy, registrationOpen: false }
    if (reason === 'demoted') lockedAccount = { ...lockedAccount!, role: 'captain' }
    if (reason === 'inactive') lockedAccount = null
    if (reason === 'other actor') mocks.admin.mockResolvedValue({ user: { ...owner, userId: 'other-owner' } })
    if (reason === 'changed CSV') input = confirmation({ source: Buffer.from(csv.replace('Taylor', 'Other')).toString('base64') })
    if (reason === 'expired') receipt!.createdAt = new Date(importedAt)
    expect(await importConfirm({}, input)).toHaveProperty('error')
    expect(writes.map(w => w.values.action)).toEqual(['crew.import.preview'])
  })

  it('requires a fresh preview form if policy changes before the receipt is stored', async () => {
    lockedPolicy = { ...policy, revision: anotherRevision }
    expect(await preview()).toHaveProperty('error')
    expect(writes).toEqual([])
  })

  it('does not overwrite an address added after preview', async () => {
    expect(await preview()).toHaveProperty('receipt', receiptId)
    collisions = [actor.email]
    expect(await importConfirm({}, confirmation())).toHaveProperty('message', expect.stringContaining('0 imported; 1 skipped'))
    expect(writes.filter(w => w.table === volunteers)).toEqual([])
  })
})

describe('volunteer completion', () => {
  beforeEach(() => { lockedAccount = { id: actor.userId, role: 'volunteer', username: 'volunteer' } })

  it('allows withdrawal while registration is closed, but never collects a new permission', async () => {
    policy.registrationOpen = false
    person.answers = { crewEmailImportAddress: actor.email, crewEmailImportAt: importedAt, crewEmailImportText: importedText }
    expect(invitationReceipt(person).inviteOptIn).toBe(true)
    expect(await saveEmailPreference({}, form({ operation: 'disable' }))).toHaveProperty('message')
    expect(invitationReceipt(person).inviteOptIn).toBe(false)
    expect(await saveEmailPreference({}, form({ operation: 'enable', consent: 'on' }))).toHaveProperty('error')
  })

  it.each([true, false])('uses locked policy notices and preserves imported invitation permission (opted out: %s)', async optedOut => {
    mocks.self.mockResolvedValue(null)
    lockedAccount = { id: owner.userId, role: 'owner', username: owner.username }
    await preview()
    expect(await importConfirm({}, confirmation())).toHaveProperty('message')
    const contact = writes.find(w => w.table === volunteers)!.values
    person.answers = contact.answers as Record<string, string>
    lockedAccount = { id: actor.userId, role: 'volunteer', username: 'volunteer' }
    mocks.self.mockResolvedValue(actor)
    if (optedOut) expect(await saveEmailPreference({}, form({ operation: 'disable' }))).toHaveProperty('message')
    const invitationState = { ...person.answers }
    policy.questions = [{ id: 'review', label: 'I reviewed the rules.', mode: 'required', kind: 'attest' }]
    const result = await completeRegistration({ status: 'idle' }, registration({ 'question.review': 'on', birthdate: 'not collected',
      street: 'not collected', confirmedResidentVoter: 'on', consentText: 'spoof', consentAt: importedAt,
      volunteerId: 'other', smsConsent: 'on', 'question.crewEmailInviteSource': 'self' }))
    expect(result).toHaveProperty('status', 'sent')
    const patch = writes.filter(w => w.table === volunteers).at(-1)?.values
    expect(patch).toMatchObject({ firstName: 'Taylor', lastName: 'Example', confirmedEligibility: true,
      consentAt: expect.any(Date), consentText: `${policy.registrationConsent}\n\n${policy.eligibilityText}\n\nI reviewed the rules.`,
      smsConsentAt: null, smsConsentText: null, answers: { ...invitationState, review: 'yes' } })
    for (const field of ['email', 'volunteerId', 'emailConfirmedAt', 'birthdate', 'street', 'confirmedResidentVoter']) {
      expect(patch).not.toHaveProperty(field)
    }
    expect(invitationReceipt(person)).toEqual({
      inviteOptIn: !optedOut, consentAt: new Date(importedAt), consentText: importedText,
    })
    expect(reads.some(r => r.table === siteContent && r.lock === 'share')).toBe(true)
    expect(reads.some(r => r.table === users && r.lock === 'share' && r.sql.includes('"is_active"') &&
      r.params.includes(actor.userId) && r.params.includes(actor.volunteerId) && r.params.includes('volunteer'))).toBe(true)
  })

  it('reports required policy answers and never replays a spoofed email into the form', async () => {
    policy.questions = [{ id: 'review', label: 'I reviewed the rules.', mode: 'required', kind: 'attest' }]
    expect(await completeRegistration({ status: 'idle' }, registration())).toMatchObject({ status: 'error', errors: { 'question.review': expect.any(String) } })
    const spoofed = await completeRegistration({ status: 'idle' }, registration({ email: 'other@example.test', 'question.review': 'on' }))
    expect(spoofed).toMatchObject({ status: 'error', errors: { email: expect.any(String) } })
    expect(JSON.stringify(spoofed)).not.toContain('other@example.test')
    expect(writes).toEqual([])
  })

  it('uses the shared optional SMS notice for the submitted phone without creating invitation permission', async () => {
    policy.fields.cellPhone = 'optional'
    policy.smsConsent = 'I agree to receive texts about my shifts.'
    const result = await completeRegistration({ status: 'idle' }, registration({ cellPhone: '(202) 555-0199', smsConsent: 'on' }))
    expect(result.status).toBe('sent')
    expect(writes.find(w => w.table === volunteers)?.values).toMatchObject({ cellPhone: '2025550199',
      smsConsentAt: expect.any(Date), smsConsentText: `${policy.smsConsent} (Consented phone number: +12025550199)`, answers: {} })
    expect(invitationReceipt(person).inviteOptIn).toBe(false)
  })

  it.each(['stale', 'closed', 'closed election', 'unverified', 'promoted', 'inactive', 'relinked', 'email changed', 'already completed'])('blocks a %s completion under the write locks', async reason => {
    if (reason === 'stale') lockedPolicy = { ...policy, revision: anotherRevision }
    if (reason === 'closed') lockedPolicy = { ...policy, registrationOpen: false }
    if (reason === 'closed election') lockedElection = false
    if (reason === 'unverified') person.emailConfirmedAt = null
    if (reason === 'promoted') lockedAccount = { ...lockedAccount!, role: 'captain' }
    if (reason === 'inactive') lockedAccount = null
    if (reason === 'relinked') mocks.self.mockResolvedValue({ ...actor, volunteerId: 'formerly-linked' })
    if (reason === 'email changed') person.email = 'changed@example.test'
    if (reason === 'already completed') person.confirmedEligibility = true
    const result = await completeRegistration({ status: 'idle' }, registration())
    expect(result.status).toBe('error')
    if (reason === 'stale') expect(result.errors?._form).toBe(POLICY_CHANGED)
    expect(writes).toEqual([])
  })
})
