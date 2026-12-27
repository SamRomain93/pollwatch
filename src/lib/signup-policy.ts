/** Optional organizer cutoffs for one cycle, on top of the election's open switch.
 * Use YYYY-MM-DD for dates, and ISO instants with a UTC offset for cutoffs.
 * Leave null for no extra restrictions. Never commit your private deployment data.
 */
export type SignupPolicy = {
  earlyStart: string
  earlyEnd: string
  electionDate: string
  earlyClose: string
  dayClose: string
  registeredBefore?: string
}

export const SIGNUP_POLICY: SignupPolicy | null = null
