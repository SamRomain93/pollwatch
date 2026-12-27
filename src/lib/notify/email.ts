import { sendSmtp, smtpConfigured } from './smtp'
import { isApiProvider, prepareApi, readAccepted, type ApiProvider } from './api'
import { adapterTimeout, invalidateOAuth, oauthAccess, readLimited, signedHeaders, tlsEnabled } from './adapters'
import { canonicalEmail, CC_POLL_SOURCE, isDeliveryReceipt, mailDeliveryConfig, mailbox } from './delivery'
import { isEmailSuppressed, recordAccepted } from './delivery-store'
import { ALERT_STATUSES, DELIVERED_STATUSES, PENDING_STATUSES, RETRY_STATUSES } from './confirmation-status'
import { brandMessage, getMailBrand } from '@/lib/brand/mail'
import { brandFieldError, DEFAULT_BRAND } from '@/lib/brand/profile'
import { ORG } from '@/lib/config'
import { maskEmail as maskEmailForConsole, redactEmails } from '@/lib/redact'

// Network delivery is opt-in. Local console output is for fictional data only.
export type EmailAttachment = { name: string; content: string }

export type EmailMessage = {
  to: string
  toName?: string
  subject: string
  html: string
  text: string
  /** Attachment bodies are plain text here; base64-encoded at send time. */
  attachments?: EmailAttachment[]
}

export type SendResult = { ok: true; id?: string } | { ok: false; error: string; unknown?: true; suppressed?: true }

const CAMPAIGN_COMMANDER_TRANSACTIONAL_URL =
  'https://www.campaigncommanderapp.com/api/v1/email/transactional'

function senderIdentity(brand: Pick<typeof DEFAULT_BRAND, 'name' | 'email'>) {
  return {
    // The reply/contact address is editable; the verified sender is not.
    from: { email: process.env.EMAIL_FROM?.trim() || ORG.email, name: brand.name },
    replyTo: process.env.EMAIL_REPLY_TO?.trim() || brand.email,
  }
}
type Sender = ReturnType<typeof senderIdentity>

function isProductionDeploy(): boolean {
  if (
    process.env.NODE_ENV === 'production' ||
    ['production', 'preview'].includes(process.env.VERCEL_ENV ?? '')
  )
    return true
  // Standalone CLI tools may run without NODE_ENV. Never print a remote site's mail.
  if (process.env.SITE_URL) {
    try {
      return !['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.SITE_URL).hostname)
    } catch {
      return true
    }
  }
  return false
}

function campaignCommanderKey(): string | undefined {
  const key = process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY?.trim()
  return key || undefined
}

type ProviderChoice =
  | { provider: 'campaign-commander' | 'resend' | 'console' | 'smtp' | ApiProvider }
  | { provider: 'error'; error: string }

function resolveProvider(): ProviderChoice {
  const configured = process.env.EMAIL_PROVIDER?.trim().toLowerCase()
  if (configured === 'campaign-commander') {
    if (!campaignCommanderKey())
      return { provider: 'error', error: 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY is not set.' }
    return { provider: 'campaign-commander' }
  }
  if (isApiProvider(configured)) return { provider: configured }
  if (configured === 'smtp') return { provider: 'smtp' }
  if (configured === 'resend') return { provider: 'resend' }
  if ((!configured || configured === 'console') && !isProductionDeploy())
    return { provider: 'console' }
  return {
    provider: 'error',
    error: 'Set EMAIL_PROVIDER to a supported transactional email provider.',
  }
}
/**
 * The same JSON body Resend already accepted. Campaign Commander's guide says
 * to point that body at their API: `from` carries the display name
 * (`Name <email>`), plus `reply_to`, `to`, `subject`, `html`, `text`, and
 * `attachments`.
 */
function emailPayload(message: EmailMessage, { from, replyTo }: Sender) {
  return {
    from: `${from.name} <${from.email}>`,
    reply_to: replyTo,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
    ...(message.attachments?.length
      ? {
          attachments: message.attachments.map((attachment) => ({
            filename: attachment.name,
            content: Buffer.from(attachment.content, 'utf8').toString('base64'),
          })),
        }
      : {}),
  }
}

export type SendOptions = {
  /**
   * Static-key provider attempts for this message. Defaults to 4. Use 1 for
   * a claimed or operator-reviewed send to surface ambiguous transport errors
   * without automatically submitting the message again.
   */
  maxAttempts?: number
}

function attemptLimit(options?: SendOptions): number {
  const requested = options?.maxAttempts
  if (!requested || !Number.isFinite(requested)) return MAX_ATTEMPTS
  return Math.min(Math.max(1, Math.floor(requested)), MAX_ATTEMPTS)
}

export function supportsDeliveryChecks(): boolean {
  return resolveProvider().provider === 'campaign-commander'
}
export function confirmationStatus(id?: string) {
  if (resolveProvider().provider === 'console') return 'simulated'
  return id && supportsDeliveryChecks() ? 'queued' : 'accepted'
}

export function isMailbox(value: string) {
  return value.length <= 254 && mailbox.test(value) && !/[\x00-\x1f\x7f]/.test(value)
}
function senderError(provider: string, { from, replyTo }: Sender) {
  if (provider === 'console') return
  if (!tlsEnabled()) return 'Enable TLS certificate verification before sending email.'
  if (mailDeliveryConfig().mode === 'invalid') return 'Check EMAIL_DELIVERY_SOURCE and EMAIL_DELIVERY_WEBHOOK_SECRET in docs/delivery.md.'
  if (provider === 'smtp' && !smtpConfigured()) return 'Check SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASSWORD.'
  if ((isApiProvider(provider) || provider === 'smtp') && !process.env.EMAIL_FROM?.trim())
    return 'Set EMAIL_FROM to your verified sending address.'
  if (!isMailbox(from.email) || !isMailbox(replyTo))
    return 'Use a single mailbox for EMAIL_FROM and EMAIL_REPLY_TO.'
  if (!from.name || brandFieldError('name', from.name)) return 'Invalid email sender name.'
  if (provider === 'resend' && !process.env.RESEND_API_KEY?.trim())
    return 'RESEND_API_KEY is not set.'
}

// Only this small, non-secret projection may be shown in owner setup.
export function emailSetup() {
  const choice = resolveProvider()
  const provider = choice.provider
  if (choice.provider === 'error')
    return { provider, ok: false, attachments: false, detail: choice.error }
  const sender = senderIdentity(DEFAULT_BRAND)
  const error = senderError(provider, sender)
  if (error) return { provider, ok: false, attachments: false, detail: error }
  let attachments = true
  if (isApiProvider(provider)) {
    const prepared = prepareApi(
      provider,
      { to: 'check@example.test', subject: 'Check', text: 'Check', html: '<p>Check</p>' },
      sender.from,
      sender.replyTo,
    )
    if (!prepared.ok) return { provider, ok: false, attachments: false, detail: prepared.error }
    const receiptProblem = receiptMappingError(prepared.settings)
    if (receiptProblem) return { provider, ok: false, attachments: false, detail: receiptProblem }
    attachments = prepared.attachments
  }
  return {
    provider,
    ok: true,
    attachments,
    detail:
      provider === 'console'
        ? 'Local preview only. No messages are sent.'
        : 'Settings validated locally. Delivery has not been tested.',
  }
}

function receiptMappingError(settings: { idPath?: string; idHeader?: string }) {
  if (mailDeliveryConfig().mode === 'on' && !settings.idPath && !settings.idHeader)
    return 'Delivery callbacks require a receipt mapping (idPath or idHeader).'
}

// Do not invalidate an outstanding link for a known configuration or suppression
// failure. Transport code still checks the recipient immediately before sending.
export async function preflightEmail(to: string): Promise<Extract<SendResult, { ok: false }> | undefined> {
  const setup = emailSetup()
  if (!setup.ok) return { ok: false, error: 'Email is not configured.' }
  if (!isMailbox(to)) return { ok: false, error: 'Invalid email address.' }
  return mailGate(to)
}

async function mailGate(to: string): Promise<Extract<SendResult, { ok: false }> | undefined> {
  try {
    if (await isEmailSuppressed(canonicalEmail(to))) return { ok: false, suppressed: true, error: 'Email recipient is suppressed.' }
  } catch {
    return { ok: false, error: 'Email suppression check unavailable.' }
  }
}

async function sendViaApi(
  provider: ApiProvider,
  message: EmailMessage,
  sender: Sender,
  options?: SendOptions,
): Promise<SendResult> {
  const prepared = prepareApi(provider, message, sender.from, sender.replyTo)
  if (!prepared.ok) return prepared
  const { url, headers, body, settings, oauth, signer } = prepared
  const receiptProblem = receiptMappingError(settings)
  if (receiptProblem) return { ok: false, error: receiptProblem }
  if (oauth || signer) {
    let token: string | undefined
    if (oauth) {
      try {
        token = await oauthAccess(oauth)
      } catch {
        return { ok: false, error: 'Email OAuth token refresh failed.' }
      }
      headers.Authorization = `Bearer ${token}`
    }
    const blocked = await mailGate(message.to)
    if (blocked) return blocked
    if (signer && typeof body === 'string') Object.assign(headers, signedHeaders('pw-mail-send-v1', signer, body))
    try {
      const response = await fetch(url, {
        method: 'POST', headers, body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(adapterTimeout),
      })
      if (response.ok) return await readAccepted(response, settings)
      if (response.status === 401 && oauth && token) invalidateOAuth(oauth, token)
      void response.body?.cancel().catch(() => {})
      if (response.status >= 500) return { ok: false, unknown: true, error: 'Email adapter failed; acceptance is unknown.' }
      return { ok: false, error: `Email adapter HTTP ${response.status}.` }
    } catch {
      return { ok: false, unknown: true, error: 'Email adapter request failed; acceptance is unknown.' }
    }
  }
  try {
    const posted = await postWithRetry(
      url,
      headers,
      body,
      provider,
      message.to,
      async (response) => {
        await response.body?.cancel().catch(() => {})
        return `${provider} HTTP ${response.status}`
      },
      options,
    )
    if (!posted.ok)
      return posted.error.startsWith(`${provider} timeout:`)
        ? { ...posted, error: `${provider} timeout` }
        : posted
    return await readAccepted(posted.response, settings)
  } catch {
    return { ok: false, error: `${provider} request failed. Check the endpoint and network.` }
  }
}

export async function sendEmail(message: EmailMessage, options?: SendOptions): Promise<SendResult> {
  try {
    const choice = resolveProvider()
    if (choice.provider === 'error') {
      console.error(redactEmails(`[email] ${choice.error}`))
      return { ok: false, error: choice.error }
    }
    // Load one snapshot so body and headers agree, and give the template its
    // intact recipe. The renderer only replaces subject and content.
    const brand = await getMailBrand()
    const branded = await brandMessage(message, brand)
    const sender = senderIdentity(brand ?? DEFAULT_BRAND)
    const problem = senderError(choice.provider, sender)
    if (problem) return { ok: false, error: problem }
    if (
      !isMailbox(branded.to) ||
      /[\r\n]/.test(branded.subject) ||
      /[\r\n]/.test(branded.toName ?? '') ||
      branded.attachments?.some((file) => /[\r\n]/.test(file.name))
    ) {
      return { ok: false, error: 'Invalid email recipient or header.' }
    }
    if (choice.provider === 'console') return sendViaConsole(branded, sender)
    const delivery = mailDeliveryConfig()
    let result: SendResult
    if (choice.provider === 'smtp') {
      const blocked = await mailGate(branded.to)
      if (blocked) return blocked
      result = await sendSmtp(branded, sender)
    } else if (isApiProvider(choice.provider)) {
      result = await sendViaApi(choice.provider, branded, sender, options)
    } else if (choice.provider === 'campaign-commander') {
      result = await sendViaCampaignCommander(branded, sender, options)
    } else result = await sendViaResend(branded, sender, options)
    if (result.ok && (delivery.mode === 'on' || choice.provider === 'campaign-commander')) {
      // The provider has accepted the message. A missing receipt or storage problem
      // must not become a send error that makes a caller POST the same email again.
      if (!isDeliveryReceipt(result.id)) {
        if (delivery.mode === 'on') console.error('[delivery] provider accepted email without a usable receipt')
      } else {
        const sources = [
          ...(choice.provider === 'campaign-commander' ? [CC_POLL_SOURCE] : []),
          ...(delivery.mode === 'on' ? [delivery.source] : []),
        ]
        try {
          const id = result.id
          await Promise.all(sources.map((source) => recordAccepted(source, id, canonicalEmail(message.to))))
        } catch {
          console.error('[delivery] provider accepted email but recording its receipt failed')
        }
      }
    }
    return result
  } catch {
    console.error('[email] request failed; acceptance is unknown')
    return { ok: false, unknown: true, error: 'Email request failed; acceptance is unknown.' }
  }
}

/** Bound each provider request so failed sends return in time to schedule a retry. */
const SEND_TIMEOUT_MS = 25_000

const MAX_ATTEMPTS = 4

/**
 * Backoff between retries. Attempt 1 waits 250ms, then 500ms, then 1s.
 * A Retry-After of several minutes is cut to this cap so one message cannot
 * hold the request open.
 */
const MAX_BACKOFF_MS = 5_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function backoffMs(attempt: number, retryAfterHeader: string | null): number {
  const retryAfter = Number(retryAfterHeader)
  const waitMs =
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 250 * 2 ** (attempt - 1)
  return Math.min(waitMs, MAX_BACKOFF_MS)
}

/**
 * A stalled or cancelled fetch. Node reports `TimeoutError` for
 * `AbortSignal.timeout` and `AbortError` when the signal aborts; undici
 * sometimes wraps that error as the `cause` of a TypeError.
 */
function isTimeoutOrAbort(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error && typeof error.name === 'string' ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError') return true
  if ('cause' in error) return isTimeoutOrAbort(error.cause)
  return false
}

function timeoutMessage(provider: string): string {
  return `${provider} timeout: acceptance is unknown.`
}

type Posted = { ok: true; response: Response } | Extract<SendResult, { ok: false }>

/**
 * POST a transactional payload, retrying the cases that are worth another try.
 *
 * 429 and 5xx are the provider asking us to come back. A timeout or abort is
 * the same kind of failure: the request never got an answer, so it may work
 * on the next attempt. A 4xx other than 429 (unknown from-address, 402
 * insufficient balance, 403 forbidden) will not become valid by trying again
 * in the same second. Those wait for a later job, not this loop.
 */
async function postWithRetry(
  url: string,
  headers: Record<string, string>,
  body: string | FormData,
  provider: string,
  to: string,
  describeError: (response: Response) => Promise<string>,
  options?: SendOptions,
): Promise<Posted> {
  let lastError = 'unknown error'
  const maxAttempts = attemptLimit(options)

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const blocked = await mailGate(to)
    if (blocked) return blocked
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers,
        body,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
    } catch (error) {
      if (!isTimeoutOrAbort(error)) return { ok: false, unknown: true, error: `${provider} request failed; acceptance is unknown.` }
      lastError = timeoutMessage(provider)
      if (maxAttempts === 1) return { ok: false, unknown: true, error: lastError }
      if (attempt === maxAttempts) break
      await sleep(backoffMs(attempt, null))
      continue
    }

    if (response.ok) return { ok: true, response }

    lastError = await describeError(response)
    if (maxAttempts === 1 && response.status >= 500) return { ok: false, unknown: true, error: lastError }
    const retryable = response.status === 429 || response.status >= 500
    if (!retryable || attempt === maxAttempts) break
    await sleep(backoffMs(attempt, response.headers.get('retry-after')))
  }

  return { ok: false, error: lastError }
}

/**
 * Campaign Commander transactional send.
 *
 * POST https://www.campaigncommanderapp.com/api/v1/email/transactional
 * Authorization: Bearer ${CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY}
 * Success is HTTP 200 `{ "id": "..." }`. Failures are JSON `{ "error": "..." }`,
 * including 402 when the balance cannot cover the recipient.
 *
 * A new organization is limited to 10 requests per minute and 200 recipients
 * per day. A 429 is retried a few times so one confirmation can survive a
 * brief limit. This function does not queue or spread a bulk run out — a
 * caller that loops over many recipients will hit the cap, and each failure
 * is returned and logged.
 *
 * Idempotency-Key is optional on the API. Callers that must send again (a new
 * reset link, a re-sent invite) do not pass one, so a repeat is a new message.
 */
async function sendViaCampaignCommander(
  message: EmailMessage,
  sender: Sender,
  options?: SendOptions,
): Promise<SendResult> {
  const apiKey = campaignCommanderKey()
  if (!apiKey) {
    const error = 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY is not set.'
    console.error(redactEmails(`[email] ${error}`))
    return { ok: false, error }
  }

  const posted = await postWithRetry(
    CAMPAIGN_COMMANDER_TRANSACTIONAL_URL,
    {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    JSON.stringify(emailPayload(message, sender)),
    'Campaign Commander',
    message.to,
    campaignCommanderError,
    options,
  )

  if (posted.ok) {
    return { ok: true, id: await readAcceptedId(posted.response) }
  }

  console.error(`[email] ${posted.error}`)
  return posted
}

async function readAcceptedId(response: Response): Promise<string | undefined> {
  try {
    const body = JSON.parse((await readLimited(response)).toString('utf8')) as { id?: unknown } | null
    return isDeliveryReceipt(body?.id) ? body.id : undefined
  } catch {
    return undefined
  }
}

const deliveryStatuses = new Set([...PENDING_STATUSES, ...DELIVERED_STATUSES, ...RETRY_STATUSES, ...ALERT_STATUSES])

// Provider errors can echo the recipient, message text or a private sign-in URL.
async function campaignCommanderError(response: Response): Promise<string> {
  await response.body?.cancel().catch(() => {})
  return `Campaign Commander ${response.status}`
}

async function sendViaResend(message: EmailMessage, sender: Sender, options?: SendOptions): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY is not set.' }

  // Same retry policy as Campaign Commander: 429, 5xx, and a timeout or
  // abort. A 4xx other than 429 is the request itself.
  const posted = await postWithRetry(
    'https://api.resend.com/emails',
    {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    JSON.stringify(emailPayload(message, sender)),
    'Resend',
    message.to,
    async (response) => {
      void response.body?.cancel().catch(() => {})
      return `Resend ${response.status}`
    },
    options,
  )

  if (!posted.ok) return posted

  return { ok: true, id: await readAcceptedId(posted.response) }
}

function sendViaConsole(message: EmailMessage, { from, replyTo }: Sender): SendResult {
  console.info(
    [
      '',
      '─── email (not sent — EMAIL_PROVIDER is console) ───',
      `From:     ${from.name} <${from.email}>`,
      `Reply-To: ${replyTo}`,
      `To:       ${maskEmailForConsole(message.to)}`,
      `Subject:  ${message.subject}`,
      ...(message.attachments?.length
        ? [`Attach:   ${message.attachments.map((a) => a.name).join(', ')}`]
        : []),
      '',
      message.text,
      '────────────────────────────────────────────────────',
      '',
    ].join('\n'),
  )
  return { ok: true, id: 'console' }
}

export type DeliveryStatus =
  { ok: true; status: string; error?: string } | { ok: false; error: string; notFound?: boolean }

/**
 * Ask Campaign Commander what happened to a queued message.
 *
 * A 202 from the send endpoint only means the message was queued. The
 * delivery outcome comes from GET /api/v1/email/transactional/{id}, which is
 * scoped to the organization that owns the API key.
 */
export async function getCampaignCommanderStatus(id: string): Promise<DeliveryStatus> {
  if (!tlsEnabled()) return { ok: false, error: 'Enable TLS certificate verification before checking status.' }
  if (!isDeliveryReceipt(id)) return { ok: false, error: 'Invalid Campaign Commander receipt.' }
  if (resolveProvider().provider !== 'campaign-commander')
    return { ok: false, error: 'Delivery status provider is not enabled.' }
  const apiKey = campaignCommanderKey()
  if (!apiKey) return { ok: false, error: 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY is not set.' }
  try {
    const response = await fetch(
      `${CAMPAIGN_COMMANDER_TRANSACTIONAL_URL}/${encodeURIComponent(id)}`,
      {
        redirect: 'error',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        cache: 'no-store',
      },
    )
    if (!response.ok) {
      return {
        ok: false,
        error: await campaignCommanderError(response),
        notFound: response.status === 404,
      }
    }
    const body = JSON.parse((await readLimited(response)).toString('utf8')) as { status?: unknown } | null
    if (typeof body?.status !== 'string' || !deliveryStatuses.has(body.status))
      return { ok: false, error: 'Campaign Commander status was not recognized.' }
    return { ok: true, status: body.status }
  } catch (error) {
    if (isTimeoutOrAbort(error))
      return { ok: false, error: 'Campaign Commander status request timed out.' }
    return { ok: false, error: 'Campaign Commander status request failed.' }
  }
}
