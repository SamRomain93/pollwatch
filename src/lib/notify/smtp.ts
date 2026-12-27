// Server-side SMTP submission. No unauthenticated, plaintext or opportunistic mode.
import { createTransport, type SMTPTransportOptions } from 'nodemailer'
import { z } from 'zod'
import { adapterTimeout, tlsEnabled } from './adapters'
import { isDeliveryReceipt } from './delivery'
import type { EmailMessage, SendResult } from './email'

function settings(): SMTPTransportOptions | undefined {
  const host = process.env.SMTP_HOST?.trim()
  const raw = process.env.SMTP_PORT?.trim() || '587'
  const user = process.env.SMTP_USER?.trim()
  const pass = process.env.SMTP_PASSWORD
  if (!tlsEnabled() || !host || !z.hostname().safeParse(host).success || !host.includes('.') ||
      !/^\d{1,5}$/.test(raw) || +raw < 1 || +raw > 65535 || !user || !pass?.trim() ||
      /[\r\n\0]/.test(user + pass)) return
  return {
    host, port: Number(raw), secure: Number(raw) === 465, requireTLS: true,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user, pass }, disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: adapterTimeout, greetingTimeout: adapterTimeout,
    socketTimeout: adapterTimeout, dnsTimeout: adapterTimeout,
  }
}

export const smtpConfigured = () => Boolean(settings())

export async function sendSmtp(message: EmailMessage, sender: {
  from: { name: string; email: string }; replyTo: string
}): Promise<SendResult> {
  const config = settings()
  if (!config) return { ok: false, error: 'Check private SMTP settings.' }
  const { from, replyTo } = sender
  const transport = createTransport(config)
  const unknown = { ok: false as const, unknown: true as const, error: 'SMTP acceptance is unknown. Check the provider before retrying.' }
  try {
    const info = await transport.sendMail({
      envelope: { from: from.email, to: [message.to] },
      from: { name: from.name, address: from.email }, replyTo, to: message.to,
      subject: message.subject, text: message.text, html: message.html,
      attachments: message.attachments?.map(file => ({ filename: file.name, content: file.content })),
    })
    if (info.accepted.length !== 1 || info.accepted[0].toLowerCase() !== message.to.toLowerCase()) return unknown
    return isDeliveryReceipt(info.messageId) ? { ok: true, id: info.messageId } : { ok: true }
  } catch {
    // Raw SMTP responses can contain addresses and the provider's internal data.
    return unknown
  } finally {
    transport.close()
  }
}
