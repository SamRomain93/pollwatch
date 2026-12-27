'use client'

import { useState } from 'react'
import { Card, INPUT_CLASS } from '@/components/ui'
import { buildMailMap, fieldLabels, initialMap, type MailMap } from '@/lib/setup/email-map'

const keys = {
  smtp: 'SMTP_PASSWORD',
  'campaign-commander': 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY',
  resend: 'RESEND_API_KEY',
  sendgrid: 'EMAIL_API_KEY',
  postmark: 'EMAIL_API_KEY',
  brevo: 'EMAIL_API_KEY',
  mailgun: 'EMAIL_API_KEY',
  api: 'EMAIL_API_KEY',
}
const labels = {
  smtp: 'SMTP over TLS',
  'campaign-commander': 'Campaign Commander',
  resend: 'Resend',
  sendgrid: 'SendGrid',
  postmark: 'Postmark',
  brevo: 'Brevo',
  mailgun: 'Mailgun',
  api: 'Other HTTPS API',
}
type Service = keyof typeof keys

export function EmailGuide() {
  const [service, setService] = useState<Service>('api')
  const [map, setMap] = useState<MailMap>(initialMap)
  let settings = '',
    error = ''
  try {
    settings = buildMailMap(map)
  } catch (e) {
    error = (e as Error).message
  }
  function input(name: keyof Omit<MailMap, 'format' | 'auth'>, label: string) {
    return (
      <label key={name} className="block text-sm font-medium">
        {label}
        <input
          className={`${INPUT_CLASS} mt-1 font-mono`}
          autoComplete="off"
          spellCheck={false}
          maxLength={140}
          value={map[name]}
          onChange={(e) => setMap({ ...map, [name]: e.target.value })}
        />
      </label>
    )
  }
  return (
    <section className="mt-10 max-w-3xl scroll-mt-20" id="email-guide">
      <Card>
        <h2 className="text-xl font-semibold">Connect an email service</h2>
        <p className="mt-2 text-sm text-muted">
          This guide only generates instructions. It does not save settings or send messages. Never
          enter credentials here.
        </p>
        <label className="mt-5 block font-medium">
          Service
          <select
            className={`${INPUT_CLASS} mt-1`}
            value={service}
            onChange={(e) => setService(e.target.value as Service)}
          >
            {(Object.keys(labels) as Service[]).map((s) => (
              <option key={s} value={s}>
                {labels[s]}
              </option>
            ))}
          </select>
        </label>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm">
          <li>
            In your private server settings, set <code>EMAIL_PROVIDER={service}</code> and put the
            verified sender address in <code>EMAIL_FROM</code>.
          </li>
          <li>To change where replies go, set <code>EMAIL_REPLY_TO</code>.</li>
          <li>
            Use a monitored reply or sender mailbox for service notices. To receive volunteer
            details, set <code>CONFIRMATION_ALERT_EMAIL</code> to a restricted organizer inbox.
            Check the alert mode in Installation health before opening registration.
          </li>
          {service === 'smtp' && (
            <li>Set <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code> and <code>SMTP_PASSWORD</code>. Use port 465 for implicit TLS or 587 for required STARTTLS.</li>
          )}
          {service !== 'smtp' && (service !== 'api' || (map.auth !== 'oauth2' && map.auth !== 'hmac')) && (
            <li>Store the sending key in <code className="break-all">{keys[service]}</code>.</li>
          )}
          {service === 'mailgun' && (
            <li>
              Set <code>MAILGUN_DOMAIN</code> and <code>MAILGUN_REGION</code> (us or eu).
            </li>
          )}
          {service === 'api' && (
            <li>
              Put the final HTTPS send URL in <code>EMAIL_API_URL</code>. Leave{' '}
              <code>EMAIL_API_CONFIG</code> blank only when using the default Bearer-key relay
              contract. Otherwise, use the mapping below.
            </li>
          )}
        </ol>
        {service === 'api' && (
          <details className="mt-4 rounded-lg border border-line p-4">
            <summary className="cursor-pointer font-semibold">Map custom API fields</summary>
            <p className="mt-2 text-sm text-muted">
              Enter field names from your API documentation, not email addresses or message content.
              Leave unused fields blank. For nested JSON use paths like <code>sender.email</code>{' '}
              and <code>recipients.0.email</code>.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Request body
                <select
                  className={`${INPUT_CLASS} mt-1`}
                  value={map.format}
                  onChange={(e) => setMap({ ...map, format: e.target.value as MailMap['format'] })}
                >
                  <option value="json">JSON</option>
                  <option value="form">URL-encoded form</option>
                  <option value="multipart">Multipart form</option>
                </select>
              </label>
              <label className="text-sm font-medium">
                Authentication
                <select
                  className={`${INPUT_CLASS} mt-1`}
                  value={map.auth}
                  onChange={(e) =>
                    setMap({ ...map, auth: e.target.value as MailMap['auth'], keyName: '' })
                  }
                >
                  <option value="bearer">Bearer token</option>
                  <option value="header">API key in a header</option>
                  <option value="field">API key in the body</option>
                  <option value="oauth2">OAuth 2.0 refresh token</option>
                  <option value="hmac">Signed HTTPS relay (HMAC)</option>
                </select>
              </label>
              {(map.auth === 'header' || map.auth === 'field') &&
                input(
                  'keyName',
                  map.auth === 'header' ? 'Header name only' : 'Key field name only',
                )}
              {(Object.keys(fieldLabels) as (keyof typeof fieldLabels)[]).map((key) =>
                input(key, fieldLabels[key]),
              )}
              {input('idPath', 'Response message ID path (optional)')}
            </div>
            {map.auth === 'oauth2' && (
              <p className="mt-4 text-sm">
                Set <code>EMAIL_OAUTH_TOKEN_URL</code>, <code>EMAIL_OAUTH_CLIENT_ID</code>,{' '}
                <code>EMAIL_OAUTH_CLIENT_SECRET</code> and <code>EMAIL_OAUTH_REFRESH_TOKEN</code>{' '}
                on the server. See the client-authentication and token rotation instructions in{' '}
                <code>docs/email.md</code>.
              </p>
            )}
            {map.auth === 'hmac' && (
              <p className="mt-4 text-sm">
                Set <code>EMAIL_API_SIGNING_SECRET</code> on the server and relay. It signs the
                timestamp and the exact JSON or form bytes; see the contract in <code>docs/email.md</code>.
              </p>
            )}
            {error ? (
              <p role="alert" className="mt-4 font-semibold">
                {error}
              </p>
            ) : (
              <label className="mt-4 block text-sm font-medium">
                Copy this value to EMAIL_API_CONFIG
                <textarea
                  className={`${INPUT_CLASS} mt-1 font-mono text-sm`}
                  rows={5}
                  value={settings}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
            )}
            <p className="mt-3 text-sm text-muted">
              This mapping assumes HTTP success means accepted and sends no files. For
              acknowledgements in the body, attachments or more options, see docs/email.md.
            </p>
          </details>
        )}
        <p className="mt-4 text-sm text-muted">
          On the server run <code>npm run email:check</code>. Restart the app after changing mail
          settings. API acceptance is not proof of delivery. To receive signed delivery and
          suppression events, configure <code>EMAIL_DELIVERY_SOURCE</code>,{' '}
          <code>EMAIL_DELIVERY_WEBHOOK_SECRET</code> and a response receipt as shown in{' '}
          <code>docs/delivery.md</code>. Check a test message before opening sign-ups.
        </p>
      </Card>
    </section>
  )
}
