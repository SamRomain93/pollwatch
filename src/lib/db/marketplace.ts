// Never infer the target of startup migrations from the presence of a provider URL.
// The deployment template requires the operator to opt in to a new, dedicated project.
function productionBinding(env: NodeJS.ProcessEnv): boolean {
  return env.POLLWATCHER_DEPLOYMENT === 'supabase-session' &&
    env.VERCEL === '1' && env.VERCEL_ENV === 'production' &&
    (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'production')
}

export function marketplaceDatabase(env: NodeJS.ProcessEnv): string | undefined {
  if (!productionBinding(env) || env.DATABASE_URL?.trim()) return undefined
  const ref = env.SUPABASE_PROJECT_REF
  const host = env.POSTGRES_POOLER_HOST
  const password = env.POSTGRES_PASSWORD
  if (!ref || !/^[a-z0-9]{20}$/.test(ref) ||
      env.SUPABASE_URL?.replace(/\/$/, '') !== `https://${ref}.supabase.co` ||
      !host || !/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) ||
      env.POSTGRES_DATABASE !== 'postgres' ||
      (env.POSTGRES_USER && !['postgres', `postgres.${ref}`].includes(env.POSTGRES_USER)) ||
      !password?.trim() || password.includes('\0')) return undefined
  // The shared pooler's session port supports the installer's advisory locks.
  const url = new URL(`postgresql://${host}:5432/postgres`)
  url.username = `postgres.${ref}`
  url.password = encodeURIComponent(password)
  return url.href
}

export function configuredSiteUrl(value: string | undefined, env: NodeJS.ProcessEnv): string | undefined {
  if (value?.trim()) return value.trim()
  if (!productionBinding(env)) return undefined
  // VERCEL_URL and request Host may be preview or transient domains. Neither is trusted.
  const host = env.VERCEL_PROJECT_PRODUCTION_URL
  if (!host || host.length > 253 || !/\.[a-z]{2,63}$/.test(host) ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return undefined
  return `https://${host}`
}
