import { DEFAULT_BRAND, type PublicBrand } from './brand/profile'
import { describeReminderSchedule } from './config'

export type FaqItem = { q: string; a: string }
export type FaqSection = { intro: string; items: FaqItem[] }
export function getFaq(brand: Pick<PublicBrand, 'name' | 'email'>) {
  return {
    volunteer: {
      intro: 'Manage your availability and confirm requirements with the organizer.',
      items: [
        { q: 'Is a reservation an official designation?', a: 'No. Confirm eligibility, training and credentials with the organizer before attending.' },
        { q: 'When do reminders go out?', a: `If enabled, reminders are scheduled ${describeReminderSchedule()}. Check My shifts even if an email is missing.` },
        { q: 'What if I cannot attend?', a: `Release the shift in My shifts and notify ${brand.name} at ${brand.email}.` },
      ],
    },
    captain: {
      intro: 'Coordinate only the locations assigned to you.',
      items: [{ q: 'Why are some locations missing?', a: 'Your access is limited to your assigned locations. Ask an administrator to check your assignments.' }],
    },
    super: {
      intro: 'Coordinate coverage and review registrations.',
      items: [{ q: 'How should I handle exports?', a: 'Limit access to authorized organizers. Use protected storage and remove copies when no longer needed.' }],
    },
    owner: {
      intro: 'Manage access and deployment settings.',
      items: [{ q: 'How do I limit access?', a: 'Grant the least privileged role that works, verify location assignments, and review access at the end of each cycle.' }],
    },
  } satisfies Record<string, FaqSection>
}
export const ROLE_FAQ = getFaq(DEFAULT_BRAND)
export type FaqRole = keyof typeof ROLE_FAQ
