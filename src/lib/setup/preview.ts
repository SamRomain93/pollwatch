import { easternDateKey, ELECTION_TZ } from '../time'
import { schedule } from './schedule'
import { SetupError, slugify } from './sites'

export function reviewDraft(form: FormData, defaultState?: string) {
  const get = (name: string) => String(form.get(name) ?? '').trim()
  const times = (prefix: string) => {
    const ends = form.getAll(prefix + 'End')
    return form
      .getAll(prefix + 'Start')
      .map((start, i) => ({ start: String(start), end: String(ends[i]) }))
  }
  const name = get('name'),
    electionDate = get('date'),
    early = form.has('early')
  const election = {
    name,
    electionDate,
    kind: get('kind'),
    slug: get('slug') || `${slugify(name).slice(0, 69).replace(/-$/, '')}-${electionDate}`,
    electionDayShifts: times('day'),
    earlyVoting: early ? { start: get('first'), end: get('last'), shifts: times('early') } : null,
    designationDeadlines: {
      electionDay: get('dayDeadline') || null,
      earlyVoting: (early && get('earlyDeadline')) || null,
    },
  }
  const dayCsv = get('dayCsv'),
    earlyCsv = early ? get('earlyCsv') : ''
  const plan = schedule([election], dayCsv, earlyCsv, defaultState)
  if (electionDate < easternDateKey(new Date()))
    throw new SetupError('Choose a date that is not in the past.')
  const payload = JSON.stringify({ election, dayCsv, earlyCsv, defaultState, zone: ELECTION_TZ })
  if (payload.length > 500000 || new TextEncoder().encode(payload).length > 820000)
    throw new SetupError('The combined files are too large. Use the file importer.')
  return { payload, plan }
}
