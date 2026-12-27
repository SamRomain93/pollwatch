import {
  boolean,
  date,
  doublePrecision,
  jsonb,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/** Separate, unverified interest contacts: never feed activation or shift jobs. */
export const pollWatcherInterests = pgTable(
  'poll_watcher_interests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email').notNull(),
    consentText: text('consent_text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('poll_watcher_interests_email_unique').on(t.email)],
)

export const locationKind = pgEnum('location_kind', ['early_voting', 'election_day'])
export const electionKind = pgEnum('election_kind', ['primary', 'general', 'municipal', 'special'])
/**
 * Four ranks, ordered least to most privileged.
 *
 * `owner` is one person and holds everything, including the site's wording.
 * `super` is the organization’s administrator: everything except wording — users,
 * captains, elections, locations, all volunteer data county-wide. `captain` is
 * scoped to assigned cities and may manage only the volunteers and shifts
 * inside them. `volunteer` claims their own shifts and nothing else.
 *
 * The ranking is not implied by this array's order at runtime — see ROLE_RANK in
 * src/lib/auth/capabilities.ts, which is what enforcement reads.
 */
export const userRole = pgEnum('user_role', ['volunteer', 'captain', 'super', 'owner'])
export const slotRole = pgEnum('slot_role', ['primary', 'backup'])
export const tokenPurpose = pgEnum('token_purpose', [
  'confirm_email',
  'password_reset',
  /**
   * Distinct from password_reset because the two need different lifetimes: a
   * reset is a 2-hour window the user asked for seconds ago, an invite is a link
   * someone opens the next morning. They previously shared a purpose and a
   * confirmation page that hardcoded the 2-hour wording, so invites described
   * their own expiry incorrectly.
   */
  'admin_invite',
])
/**
 * Reminders go out a week ahead, two days ahead, and the day before.
 *
 * A two-day reminder leaves time to arrange cover.
 */
export const reminderKind = pgEnum('reminder_kind', [
  'week_before',
  'two_days_before',
  'day_before',
])
export const notifyChannel = pgEnum('notify_channel', ['email', 'sms'])

/**
 * One row per election. Organizers supply confirmed designation deadlines.
 */
export const elections = pgTable(
  'elections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    kind: electionKind('kind').notNull(),
    electionDate: date('election_date').notNull(),
    /** Null when an election has no early voting period. */
    earlyVotingStart: date('early_voting_start'),
    earlyVotingEnd: date('early_voting_end'),
    /** Election-local wall-clock shift windows, e.g. [{"start":"09:00","end":"12:00"}]. */
    earlyVotingShifts: jsonb('early_voting_shifts').$type<ShiftWindow[]>().notNull().default([]),
    electionDayShifts: jsonb('election_day_shifts').$type<ShiftWindow[]>().notNull().default([]),
    designationDeadlineEarlyVoting: timestamp('designation_deadline_early_voting', {
      withTimezone: true,
    }),
    designationDeadlineElectionDay: timestamp('designation_deadline_election_day', {
      withTimezone: true,
    }),
    /** Hidden entirely when false — used to retire past elections. */
    isActive: boolean('is_active').notNull().default(true),
    /**
     * Whether volunteers can still claim shifts.
     *
     * Keep visibility and shift enrollment independent. Default to closed.
     */
    shiftSignupsOpen: boolean('shift_signups_open').notNull().default(false),
    /** Shown to volunteers in place of the sign-up call to action. */
    signupsClosedNote: text('signups_closed_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('elections_slug_unique').on(t.slug), index('elections_date_idx').on(t.electionDate)],
)

export type ShiftWindow = { start: string; end: string }

/**
 * A registered volunteer. Created at registration, before any login exists —
 * the account in `users` is only created once they click the confirmation link.
 * Column order deliberately matches the registration form and the CSV export.
 */
export const volunteers = pgTable(
  'volunteers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    birthdate: date('birthdate'),
    street: text('street'),
    apartment: text('apartment'),
    city: text('city'),
    state: text('state'),
    postalCode: text('postal_code'),
    cellPhone: text('cell_phone'),
    email: text('email').notNull(),
    precinct: text('precinct'),
    smsConsentAt: timestamp('sms_consent_at', { withTimezone: true }),
    smsConsentText: text('sms_consent_text'),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    consentText: text('consent_text'),
    answers: jsonb('answers').$type<Record<string, string>>().notNull().default({}),
    /**
     * Eligibility answers reflect the questions actually offered. A missing
     * attestation is not permission to infer one from an earlier cycle.
     */
    confirmedResidentVoter: boolean('confirmed_resident_voter').notNull().default(false),
    confirmedEligibility: boolean('confirmed_eligibility').notNull().default(false),
    /** Null for anyone who registered before the question was asked. */
    servedBefore: boolean('served_before'),
    priorExperience: text('prior_experience'),
    /**
     * Optional recruiting roles, offered at registration. Unticked for anyone
     * who registered before the question existed.
     */
    cityManager: boolean('city_manager').notNull().default(false),
    multiPollingPlaceManager: boolean('multi_polling_place_manager').notNull().default(false),
    emailConfirmedAt: timestamp('email_confirmed_at', { withTimezone: true }),
    /**
     * Set when the confirmation link did not send.
     *
     * The retry cron selects only rows where this is set, so a registration
     * from before this column existed is never picked up: those rows stay
     * null. A later success clears it. A retry does not move it forward, so
     * the 24-hour window starts at the first failure.
     */
    confirmationFailedAt: timestamp('confirmation_failed_at', { withTimezone: true }),
    /** Set when a confirmation link is accepted by the mail provider. */
    confirmationSentAt: timestamp('confirmation_sent_at', { withTimezone: true }),
    /** How many times a confirmation link has been handed to the provider. */
    confirmationAttemptCount: integer('confirmation_attempt_count').notNull().default(0),
    /** Optional provider receipt for the latest confirmation. */
    confirmationMessageId: text('confirmation_message_id'),
    /**
     * Only a supported status service can advance `queued`. Other providers
     * report acceptance, not delivery; local previews are simulated.
     */
    confirmationDeliveryStatus: text('confirmation_delivery_status'),
    /** When the confirmations cron last asked Campaign Commander. */
    confirmationCheckedAt: timestamp('confirmation_checked_at', { withTimezone: true }),
    /**
     * Set when this address must not be emailed. Reminders to these people
     * are skipped, so they need a phone call instead.
     */
    emailSuppressedAt: timestamp('email_suppressed_at', { withTimezone: true }),
    emailSuppressionReason: text('email_suppression_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('volunteers_email_unique').on(t.email),
    index('volunteers_city_idx').on(t.city),
    index('volunteers_precinct_idx').on(t.precinct),
    index('volunteers_confirmation_failed_idx').on(t.confirmationFailedAt),
    index('volunteers_confirmation_status_idx').on(t.confirmationDeliveryStatus),
  ],
)

/** Login credentials. One row per volunteer who activated, plus standalone admins. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    volunteerId: uuid('volunteer_id').references(() => volunteers.id, { onDelete: 'cascade' }),
    username: text('username').notNull(),
    /**
     * Only set for accounts with no volunteer record — i.e. admins. Volunteers
     * are reached through `volunteers.email`. Without this an admin has no
     * address on file and so cannot be invited or sent a reset link.
     */
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    role: userRole('role').notNull().default('volunteer'),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_username_unique').on(t.username),
    uniqueIndex('users_volunteer_unique').on(t.volunteerId),
    uniqueIndex('users_email_unique').on(t.email),
  ],
)

/** Opaque, revocable server-side sessions. The cookie holds the raw token; we store only its hash. */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sessions_token_unique').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
)

/** Single-use tokens emailed to volunteers (account activation, password reset). */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Exactly one of these is set. Volunteers hold tokens before they have a user row. */
    volunteerId: uuid('volunteer_id').references(() => volunteers.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    purpose: tokenPurpose('purpose').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('auth_tokens_token_unique').on(t.tokenHash),
    index('auth_tokens_volunteer_idx').on(t.volunteerId),
    index('auth_tokens_user_idx').on(t.userId),
  ],
)

/** Locations are shared between elections. */
export const locations = pgTable(
  'locations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: locationKind('kind').notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    street: text('street').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    postalCode: text('postal_code'),
    notes: text('notes'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('locations_kind_slug_unique').on(t.kind, t.slug),
    index('locations_city_idx').on(t.city),
  ],
)

/** One site may serve multiple precincts. */
export const locationPrecincts = pgTable(
  'location_precincts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    precinct: text('precinct').notNull(),
  },
  (t) => [
    uniqueIndex('location_precincts_unique').on(t.locationId, t.precinct),
    index('location_precincts_precinct_idx').on(t.precinct),
  ],
)

/** One row per location per date per time block. */
export const shifts = pgTable(
  'shifts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    electionId: uuid('election_id')
      .notNull()
      .references(() => elections.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    shiftDate: date('shift_date').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    sortOrder: integer('sort_order').notNull(),
    primaryCapacity: integer('primary_capacity').notNull().default(1),
    backupCapacity: integer('backup_capacity').notNull().default(1),
  },
  (t) => [
    // Includes the election: two elections can legitimately fall on the same
    // day at the same location (a special run alongside a primary, say).
    uniqueIndex('shifts_election_location_start_unique').on(t.electionId, t.locationId, t.startsAt),
    index('shifts_starts_at_idx').on(t.startsAt),
    index('shifts_date_idx').on(t.shiftDate),
    index('shifts_election_idx').on(t.electionId),
  ],
)

/**
 * A volunteer has at most one assignment per shift. A transaction-locked
 * database trigger enforces the two capacities and excludes no-shows from
 * occupancy, including when two volunteers claim the last seat at once.
 */
export const shiftAssignments = pgTable(
  'shift_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shiftId: uuid('shift_id')
      .notNull()
      .references(() => shifts.id, { onDelete: 'cascade' }),
    volunteerId: uuid('volunteer_id')
      .notNull()
      .references(() => volunteers.id, { onDelete: 'cascade' }),
    slot: slotRole('slot').notNull(),
    attendance: text('attendance').$type<'pending' | 'checked_in' | 'no_show'>().notNull().default('pending'),
    attendanceAt: timestamp('attendance_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('shift_assignments_slot_idx').on(t.shiftId, t.slot),
    uniqueIndex('shift_assignments_volunteer_unique').on(t.shiftId, t.volunteerId),
    index('shift_assignments_volunteer_idx').on(t.volunteerId),
  ],
)

/**
 * Scopes a captain. A captain may be granted whole cities, individual
 * locations, or precincts; their reach is the union of all three.
 *
 * Exactly one column is set per row — enforced by a CHECK constraint, because
 * a row with two set would silently widen a captain's reach beyond what the
 * scope editor shows.
 */

// Availability is expressed in the organization's local time, never as a browser offset.
export type AvailabilityWindow = { date: string; start: string; end: string }
export const volunteerCycles = pgTable('volunteer_cycles', {
  id: uuid('id').defaultRandom().primaryKey(),
  electionId: uuid('election_id').notNull().references(() => elections.id, { onDelete: 'cascade' }),
  volunteerId: uuid('volunteer_id').notNull().references(() => volunteers.id, { onDelete: 'cascade' }),
  availability: jsonb('availability').$type<AvailabilityWindow[]>().notNull().default([]),
  trainedAt: timestamp('trained_at', { withTimezone: true }),
  approval: text('approval').$type<'pending' | 'approved' | 'declined'>().notNull().default('pending'),
  credential: text('credential').$type<'pending' | 'issued' | 'revoked'>().notNull().default('pending'),
  invitedAt: timestamp('invited_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('volunteer_cycles_unique').on(t.electionId, t.volunteerId)])

export const waitlist = pgTable('waitlist', {
  id: uuid('id').defaultRandom().primaryKey(),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id, { onDelete: 'cascade' }),
  volunteerId: uuid('volunteer_id').notNull().references(() => volunteers.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('waitlist_unique').on(t.shiftId, t.volunteerId), index('waitlist_fifo').on(t.shiftId, t.createdAt)])

// Cancellation history survives schedule replacement, but not deletion of the person or election.
export const cancellations = pgTable('cancellations', {
  id: uuid('id').defaultRandom().primaryKey(),
  electionId: uuid('election_id').notNull().references(() => elections.id, { onDelete: 'cascade' }),
  locationId: uuid('location_id').references(() => locations.id, { onDelete: 'set null' }),
  volunteerId: uuid('volunteer_id').notNull().references(() => volunteers.id, { onDelete: 'cascade' }),
  shiftId: uuid('shift_id'),
  slot: slotRole('slot').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('cancellations_election_idx').on(t.electionId, t.cancelledAt)])

export const captainScopes = pgTable(
  'captain_scopes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    city: text('city'),
    locationId: uuid('location_id').references(() => locations.id, { onDelete: 'cascade' }),
    precinct: text('precinct'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('captain_scopes_user_idx').on(t.userId)],
)

/** Idempotency ledger for reminders — the unique index is what stops double-sends. */
export const remindersSent = pgTable(
  'reminders_sent',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    assignmentId: uuid('assignment_id')
      .notNull()
      .references(() => shiftAssignments.id, { onDelete: 'cascade' }),
    kind: reminderKind('kind').notNull(),
    channel: notifyChannel('channel').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Set when we know the message did not get through.
     *
     * Load-bearing: the job's own "already sent" predicate requires this to be
     * null, so writing a reason here is what makes the next run try again.
     */
    error: text('error'),
    /**
     * The id the email provider returned for the message. Stored so a failed
     * send can be matched to the exact reminder it belongs to.
     */
    providerMessageId: text('provider_message_id'),
  },
  (t) => [
    uniqueIndex('reminders_sent_unique').on(t.assignmentId, t.kind, t.channel),
    index('reminders_sent_provider_msg_idx').on(t.providerMessageId),
  ],
)

export const authAttemptKind = pgEnum('auth_attempt_kind', [
  'sign_in',
  'register',
  'activate',
  'password_reset',
  'interest',
])

/**
 * Rate-limiting ledger for the unauthenticated endpoints.
 *
 * `ipHash` rather than the raw address: equality is all a limiter needs, and
 * this table would otherwise be a log of which volunteer connected from where.
 */
export const authAttempts = pgTable(
  'auth_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: authAttemptKind('kind').notNull(),
    /** Username or email the attempt was against; null when none was supplied. */
    identifier: text('identifier'),
    ipHash: text('ip_hash').notNull(),
    succeeded: boolean('succeeded').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auth_attempts_ip_idx').on(t.kind, t.ipHash, t.createdAt),
    index('auth_attempts_identity_idx').on(t.kind, t.identifier, t.ipHash, t.createdAt),
    index('auth_attempts_created_idx').on(t.createdAt),
  ],
)

/**
 * Owner-editable site wording, keyed by a closed union declared in
 * `src/lib/content-defaults.ts`. A key the code does not know is never read, and
 * every key has a compiled-in fallback, so an empty table — or an unreachable
 * database — renders exactly what ships in the repo.
 *
 * Separate from `elections` on purpose: `scripts/seed.ts` upserts elections, and
 * the documented way to add a cycle is to re-seed, which would revert edits.
 */
export const siteContent = pgTable('site_content', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  /** Kept as a record of who to ask about a change; null once that account is deleted. */
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Who did what to whom in the admin area.
 *
 * Delegating write access to captains means changes now happen that the owner
 * did not make and cannot see. Releasing a shift assignment is destructive and
 * cascades its reminder rows, so without this there would be no evidence a slot
 * was ever held.
 *
 * `actorUsername` and `actorRole` are denormalised so the trail survives the
 * account being demoted or deleted. `actorRole` is deliberately plain text, not
 * the `user_role` enum: this is a historical record whose whole purpose is to
 * outlive changes to the live role model, and binding it to the enum would make
 * every future role change a two-table migration.
 */
export const adminAudit = pgTable(
  'admin_audit',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUsername: text('actor_username').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    /** 'allowed' or 'denied'. Denials are the highest-signal rows in the table. */
    outcome: text('outcome').notNull(),
    subjectType: text('subject_type'),
    subjectId: uuid('subject_id'),
    /**
     * Written only by the typed helper in `src/lib/admin/audit.ts`, never by
     * spreading a row — this table is readable by admins and must never come to
     * hold a date of birth, a home address, or a password hash.
     */
    detail: jsonb('detail').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('admin_audit_created_idx').on(t.createdAt),
    index('admin_audit_actor_idx').on(t.actorUserId),
    index('admin_audit_subject_idx').on(t.subjectId),
  ],
)

export type Election = typeof elections.$inferSelect
export type ElectionKind = (typeof electionKind.enumValues)[number]
export type Volunteer = typeof volunteers.$inferSelect
export type User = typeof users.$inferSelect
export type Location = typeof locations.$inferSelect
export type Shift = typeof shifts.$inferSelect
export type ShiftAssignment = typeof shiftAssignments.$inferSelect
/**
 * When each scheduled job last ran, and whether it worked.
 *
 * Two jobs to do. It gives the daily digest a watermark, so it reports what has
 * happened since it last succeeded rather than assuming a fixed 24 hours — a
 * missed run then catches up instead of losing a day of activity.
 *
 * And it answers "is the cron actually firing?", which for most of this
 * project's life could only be established by waiting for an email to arrive.
 */
export const cronRuns = pgTable(
  'cron_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    job: text('job').notNull(),
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
    ok: boolean('ok').notNull(),
    /** Small operational summary — counts, never anybody's details. */
    detail: jsonb('detail').notNull().default({}),
  },
  (t) => [index('cron_runs_job_idx').on(t.job, t.ranAt)],
)

/** Validation diagnostics contain field names only. Do not persist submitted values. */
export const formRejections = pgTable(
  'form_rejections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Which form: 'register', 'volunteer.create', and so on. */
    form: text('form').notNull(),
    /** The field names that failed. Never their contents. */
    fields: text('fields').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('form_rejections_form_idx').on(t.form, t.createdAt)],
)

/**
 * When an operator alert last went out.
 *
 * One row per kind. The confirmation-failure alert claims its row and refuses
 * to send again until an hour has passed, so a burst of sign-ups during a
 * provider outage is one email, not one per person.
 */
export const adminAlerts = pgTable('admin_alerts', {
  kind: text('kind').primaryKey(),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }).notNull(),
})

export type FormRejection = typeof formRejections.$inferSelect
export type CronRun = typeof cronRuns.$inferSelect
export type AdminAlert = typeof adminAlerts.$inferSelect
export type SiteContent = typeof siteContent.$inferSelect
export type AdminAuditEntry = typeof adminAudit.$inferSelect
export type UserRole = (typeof userRole.enumValues)[number]
export type LocationKind = (typeof locationKind.enumValues)[number]
export type SlotRole = (typeof slotRole.enumValues)[number]
