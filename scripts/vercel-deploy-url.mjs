#!/usr/bin/env node
// Generate a deploy-button URL locally. This program never contacts a service.
const repository = process.argv[2]
const repo = repository && URL.canParse(repository) ? new URL(repository) : null
if (process.argv.length !== 3 || !repo || repo.protocol !== 'https:' || repo.port ||
    repo.username || repo.password || repo.search || repo.hash ||
    !['github.com', 'gitlab.com', 'bitbucket.org'].includes(repo.hostname) ||
    !/^\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\/?$/.test(repo.pathname)) {
  console.error('Usage: node scripts/vercel-deploy-url.mjs https://github.com/owner/repository')
  console.error('Use an HTTPS repository root on GitHub, GitLab, or Bitbucket, without credentials or URL parameters.')
  process.exit(64)
}

const deploy = new URL('https://vercel.com/new/clone')
deploy.searchParams.set('repository-url', repo.href)
deploy.searchParams.set('env', 'SETUP_TOKEN,POLLWATCHER_DEPLOYMENT,NEXT_PUBLIC_TIME_ZONE')
deploy.searchParams.set('envDescription', 'Create a new dedicated Supabase project. Enter supabase-session for POLLWATCHER_DEPLOYMENT and a private random SETUP_TOKEN (64 hex characters). Set the election time zone (IANA name).')
deploy.searchParams.set('stores', JSON.stringify([
  { type: 'integration', integrationSlug: 'supabase', productSlug: 'supabase', protocol: 'storage', allowConnectExistingProduct: false },
]))
console.log(deploy.href)
