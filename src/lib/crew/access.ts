import 'server-only'

import { getAdminContext } from '@/lib/auth/dal'
import { getSessionUser, type SessionUser } from '@/lib/auth/session'

export async function countyCrewAccess() {
  const context = await getAdminContext()
  return context?.scope.kind === 'county' && context.can('users.manage') ? context : null
}

export async function ownCrewAccess(): Promise<(SessionUser & { volunteerId: string }) | null> {
  const user = await getSessionUser()
  return user?.role === 'volunteer' && user.volunteerId ? { ...user, volunteerId: user.volunteerId } : null
}
