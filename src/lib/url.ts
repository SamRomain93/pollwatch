import 'server-only'
import { configuredSiteUrl } from './db/marketplace'

/** Never derive password or invitation links from an incoming request host. */
export async function siteUrl(): Promise<string> {
  const value = configuredSiteUrl(process.env.SITE_URL, process.env)
  if (!value && process.env.NODE_ENV !== 'production') return 'http://localhost:3000'
  if (!value) throw new Error('Set SITE_URL to the public site origin.')
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('SITE_URL requires an HTTPS origin, or a local development origin.')
  }
  return url.origin
}
