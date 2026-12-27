import { signOut } from '@/app/sign-in/actions'
import { destinations } from '@/lib/admin/navigation'
import { ROLE_LABEL } from '@/lib/auth/capabilities'
import { requireAdmin } from '@/lib/auth/dal'
import { AdminTools } from './tools'

export const dynamic = 'force-dynamic'

export default async function AdminLayout({children}:LayoutProps<'/admin'>) {
  const {user,role,can}=await requireAdmin()
  return <div>
    <div className="border-b border-line bg-surface-muted">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 px-4 py-1 sm:px-6">
        <p className="min-w-0 break-all text-sm text-muted"><span className="font-semibold text-foreground">{ROLE_LABEL[role]}</span> · {user.username}</p>
        <form action={signOut}><button className="min-h-11 rounded-md px-2 text-sm font-medium underline underline-offset-4">Sign out</button></form>
      </div>
      <AdminTools groups={destinations(can)}/>
    </div>
    {children}
  </div>
}
