import { z } from 'zod'

// Shared by the server, browser forms and operator CLI. Do not trim or
// normalize the saved password. Existing logins are checked separately.
export const passwordHint = 'Use at least 12 characters excluding outer spaces, with a letter (A-Z) and number. Maximum 72 UTF-8 bytes.'
export const newPassword = z.string()
  .max(72, passwordHint)
  .refine((value) => Array.from(value.trim()).length >= 12, passwordHint)
  .regex(/[a-zA-Z]/, 'Password must contain a letter (A-Z).')
  .regex(/[0-9]/, 'Password must contain a number.')
  .refine((value) => !value.includes('\0') && new TextEncoder().encode(value).length <= 72, passwordHint)
