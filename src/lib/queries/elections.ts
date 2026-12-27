import 'server-only'

import { and, asc, eq, gte, sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import { occupiedByShift, totalOccupied, totalSeats } from '@/lib/queries/seat-totals'
import { easternDateKey } from '@/lib/time'
import { elections, shifts, type Election } from '@/lib/db/schema'

export type ElectionSummary = Election & {
  primarySlots: number
  backupSlots: number
  shiftDays: number
  totalSlots: number
  filledSlots: number
  hasEarlyVoting: boolean
}

/** Active elections whose date has not passed, soonest first. */
export async function listElections(includePast = false): Promise<ElectionSummary[]> {
  // Do not drop a cycle from the site at UTC midnight while the local
  // election day is still in progress.
  const booked = occupiedByShift()
  const today = easternDateKey(new Date())

  const rows = await db
    .select({
      election: elections,
      primarySlots: sql<number>`coalesce(sum(${shifts.primaryCapacity}),0)::int`,
      backupSlots: sql<number>`coalesce(sum(${shifts.backupCapacity}),0)::int`,
      shiftDays: sql<number>`count(distinct ${shifts.shiftDate})::int`,
      totalSlots: totalSeats,
      filledSlots: totalOccupied(booked),
    })
    .from(elections)
    .leftJoin(shifts, eq(shifts.electionId, elections.id))
    .leftJoin(booked, eq(booked.shiftId, shifts.id))
    .where(
      includePast
        ? eq(elections.isActive, true)
        : and(eq(elections.isActive, true), gte(elections.electionDate, today)),
    )
    .groupBy(elections.id)
    .orderBy(asc(elections.electionDate))

  return rows.map((row) => ({
    ...row.election,
    primarySlots: row.primarySlots,
    backupSlots: row.backupSlots,
    shiftDays: row.shiftDays,
    totalSlots: row.totalSlots,
    filledSlots: row.filledSlots,
    hasEarlyVoting: Boolean(row.election.earlyVotingStart && row.election.earlyVotingEnd),
  }))
}

/**
 * An election plus whether its designation deadlines have passed.
 *
 * Computed by Postgres rather than compared against `Date.now()` in a
 * component: a render must be pure, and the database clock is also the one
 * consistent answer across serverless regions.
 */
export type ElectionWithDeadlines = Election & {
  earlyVotingDeadlinePassed: boolean
  electionDayDeadlinePassed: boolean
}

const deadlineFlags = {
  earlyVotingDeadlinePassed: sql<boolean>`coalesce(${elections.designationDeadlineEarlyVoting} < now(), false)`,
  electionDayDeadlinePassed: sql<boolean>`coalesce(${elections.designationDeadlineElectionDay} < now(), false)`,
}

export async function getElection(slug: string): Promise<ElectionWithDeadlines | null> {
  const [row] = await db
    .select({ election: elections, ...deadlineFlags })
    .from(elections)
    .where(eq(elections.slug, slug))
    .limit(1)
  if (!row) return null
  return {
    ...row.election,
    earlyVotingDeadlinePassed: row.earlyVotingDeadlinePassed,
    electionDayDeadlinePassed: row.electionDayDeadlinePassed,
  }
}

/**
 * The election a volunteer most likely means when they have not chosen one:
 * the soonest still ahead of us.
 *
 * Kept for callers that need a date to display even when sign-ups are closed
 * (the home page's turnout reminder). Anything that takes a registration from
 * the answer must use `nextElection` instead — a null there means closed, and
 * must be honoured as closed.
 */
/**
 * The election a volunteer registering today would actually be signing up for.
 *
 * Only show deadlines for an open election.
 *
 * Null when nothing is open, so the page says so rather than rendering a
 * closed election's paperwork as if it applied. A registration taken when no
 * election is open is a dead record — nobody can be designated from it.
 */
export async function nextElection(): Promise<ElectionWithDeadlines | null> {
  const all = await listElections()
  const next = all.find((e) => e.shiftSignupsOpen)
  return next ? getElection(next.slug) : null
}