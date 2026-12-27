import { describe, expect, it } from 'vitest'

import { decideDeliveryAction } from './confirmation-status'

const base = { previousStatus: 'queued', emailConfirmed: false, stuck: false }

describe('decideDeliveryAction', () => {
  it('records delivered for a volunteer who already confirmed', () => {
    expect(decideDeliveryAction({ ...base, status: 'delivered', emailConfirmed: true })).toEqual({
      kind: 'delivered',
      status: 'delivered',
    })
  })

  it('keeps polling transport acceptance without claiming delivery or alerting that the queue is stuck', () => {
    expect(decideDeliveryAction({ ...base, status: 'sent', stuck: true })).toEqual({
      kind: 'pending', status: 'sent', alertStuck: false,
    })
  })

  it('flags a failed send for retry only when not confirmed', () => {
    expect(decideDeliveryAction({ ...base, status: 'failed' }).kind).toBe('retry')
    expect(decideDeliveryAction({ ...base, status: 'failed', emailConfirmed: true })).toEqual({
      kind: 'record',
      status: 'failed',
    })
  })

  it('alerts on a bounce only when not confirmed', () => {
    expect(decideDeliveryAction({ ...base, status: 'bounced' }).kind).toBe('alert')
    expect(decideDeliveryAction({ ...base, status: 'bounced', emailConfirmed: true }).kind).toBe('record')
  })

  it('keeps pending and alerts a stuck message only when not confirmed', () => {
    expect(decideDeliveryAction({ ...base, status: 'sending', stuck: true })).toEqual({
      kind: 'pending',
      status: 'sending',
      alertStuck: true,
    })
    expect(decideDeliveryAction({ ...base, status: 'queued', stuck: true, emailConfirmed: true })).toEqual({
      kind: 'pending',
      status: 'queued',
      alertStuck: false,
    })
  })

  it('keeps the previous status for an unrecognized one', () => {
    expect(decideDeliveryAction({ ...base, status: 'weird', previousStatus: 'reserved' }).status).toBe('reserved')
  })
})
