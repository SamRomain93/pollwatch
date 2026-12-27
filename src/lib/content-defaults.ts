/**
 * Compiled-in fallback for every piece of editable wording.
 *
 * Deliberately free of `server-only`, the database, and Next: this module is
 * imported by the error page, which renders precisely when the database may be
 * what failed, and by Client Components that cannot await a query. An empty
 * `site_content` table therefore renders exactly what ships in the repo.
 *
 * What belongs here is PROSE — sentences a non-technical owner would want to
 * reword. What does not: dates, addresses, shift windows and deadlines, which
 * are operational data and live in `elections` and the CSV files; validation
 * messages, which describe rules the code enforces and would become lies if they
 * could drift; and email bodies, which are assembled from fragments and escaped
 * per-value rather than wholesale.
 */

export const CONTENT_KEYS = [
  'home.h1',
  'home.lede',
  'home.slotsNote',
  'instructions.body',
  'contact.lede',
  'register.consentDisclosure',
] as const

export type ContentKey = (typeof CONTENT_KEYS)[number]

/**
 * `instructions.body` has no literal here — it falls back to
 * `src/content/instructions.md`, which stays in the repo so it remains
 * reviewable and diffable until someone actually edits it through the admin UI.
 */
export const CONTENT_DEFAULTS: Record<Exclude<ContentKey, 'instructions.body'>, string> = {
  'home.h1': '{Term} shift sign-up',
  'home.lede':
    'Choose a location and a time you can cover. Confirm eligibility and training requirements before volunteering.',
  // {shifts} is the legacy placeholder name for primary slot capacity.
  'home.slotsNote':
    'Primary slots: {shifts}. Backup slots: {backups}. Total slots: {total}.',
  'contact.lede': 'Questions about volunteering? Get in touch.',
  'register.consentDisclosure':
    'Organizers use your details to manage registration, confirm eligibility and coordinate shifts. Registration does not subscribe you to a general mailing list.',
}

export const CONTENT_LABEL: Record<ContentKey, string> = {
  'home.h1': 'Home page heading',
  'home.lede': 'Home page introduction',
  'home.slotsNote': 'Home page note about shifts and backups',
  'instructions.body': 'Instructions page (Markdown)',
  'contact.lede': 'Contact page introduction',
  'register.consentDisclosure': 'Registration consent notice',
}

export const CONTENT_HELP: Record<ContentKey, string> = {
  'home.h1': 'The large heading at the top of the home page. Use {Term} for the configured volunteer role with a capital first letter.',
  'home.lede': 'The paragraph directly under the heading.',
  'home.slotsNote':
    'Write {shifts} for primary slots, {backups} for backup slots and {total} for all slots. Counts come from each election’s schedule. Use {term} for the configured volunteer role.',
  'instructions.body':
    'The whole instructions page. Markdown: # for headings, ** for bold, - for bullets, [text](https://…) for links.',
  'contact.lede': 'The sentence above the contact details.',
  'register.consentDisclosure':
    'Shown on the registration form. Explain the uses of the data and the purpose of transactional emails.',
}
