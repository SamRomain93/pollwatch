// Public, pure mapping helper. It knows field names, never provider credentials.
export const fieldLabels = {
  to: 'Recipient',
  fromEmail: 'Sender email',
  fromName: 'Sender name',
  from: 'Name <email> together',
  replyTo: 'Reply address',
  subject: 'Subject',
  text: 'Plain text',
  html: 'HTML',
}
export type MailMap = Record<keyof typeof fieldLabels, string> & {
  format: 'json' | 'form' | 'multipart'
  auth: 'bearer' | 'header' | 'field' | 'oauth2' | 'hmac'
  keyName: string
  idPath: string
}
export const initialMap: MailMap = {
  format: 'json',
  auth: 'bearer',
  keyName: '',
  idPath: '',
  to: 'to',
  fromEmail: 'fromEmail',
  fromName: 'fromName',
  from: '',
  replyTo: 'replyTo',
  subject: 'subject',
  text: 'text',
  html: 'html',
}

const valid = (key: string) =>
  /^[A-Za-z_][A-Za-z_0-9:-]*$/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key)
function parts(value: string) {
  const path = value.split('.')
  if (path.length > 16 || path.some((v, i) => !valid(v) && !(i > 0 && v === '0')))
    throw new Error('Choose field names, using .0 for an array entry. Do not enter values or keys.')
  return path
}
export function buildMailMap(input: MailMap) {
  const { format, auth, keyName, idPath } = input
  if (auth === 'hmac' && format === 'multipart')
    throw new Error('Signed requests require JSON or URL-encoded form encoding.')
  if (!input.to.trim() || !input.subject.trim() || !(input.html.trim() || input.text.trim()))
    throw new Error('Map a recipient, a subject, and a plain text or HTML body.')
  if (idPath) parts(idPath)
  const body: Record<string, unknown> = {}
  for (const token of Object.keys(fieldLabels) as (keyof typeof fieldLabels)[]) {
    const field = input[token].trim()
    if (!field) continue
    const path = parts(field)
    if (format !== 'json' && path.length > 1)
      throw new Error('Use flat fields for form or multipart requests.')
    let parent = body
    for (const [i, key] of path.entries()) {
      const last = i === path.length - 1
      const wantArray = path[i + 1] === '0'
      if (!Object.hasOwn(parent, key)) {
        parent[key] = last ? `{{${token}}}` : wantArray ? [] : {}
      } else if (
        last ||
        typeof parent[key] !== 'object' ||
        Array.isArray(parent[key]) !== wantArray
      ) {
        throw new Error('Choose distinct fields. Do not use a field as both a value and a group.')
      }
      if (!last) parent = parent[key] as Record<string, unknown>
    }
  }
  if ((auth === 'header' || auth === 'field') && !valid(keyName))
    throw new Error('Enter the key field or header name only, not a credential.')
  if (
    auth === 'header' &&
    (!/^[\w-]+$/.test(keyName) ||
      /^(accept|cookie|host|connection|transfer-encoding|content-type|content-length|set-cookie|proxy-authorization|upgrade|x-pw-timestamp|x-pw-signature)$/i.test(
        keyName,
      ))
  )
    throw new Error('Use a dedicated API key header.')
  if (auth === 'field' && Object.hasOwn(body, keyName))
    throw new Error('The key field may not replace another field.')
  return JSON.stringify({
    format,
    body,
    auth: auth === 'bearer' ? undefined : auth === 'header' || auth === 'field' ? { [auth]: keyName } : { type: auth },
    idPath: idPath || undefined,
  })
}
