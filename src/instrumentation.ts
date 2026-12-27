export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return
  const { prepareInstallation } = await import('./lib/installation/runtime')
  await prepareInstallation()
}
