import Link from 'next/link'
import { cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'

export function PageShell({
  children,
  width = 'wide',
}: {
  children: ReactNode
  width?: 'wide' | 'narrow'
}) {
  return (
    <div
      className={`mx-auto px-4 py-6 sm:px-6 sm:py-14 ${
        width === 'narrow' ? 'max-w-2xl' : 'max-w-6xl'
      }`}
    >
      {children}
    </div>
  )
}

export function PageHeader({
  eyebrow,
  title,
  lede,
  actions,
}: {
  eyebrow?: string
  title: string
  lede?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="mb-8 border-b border-line pb-6">
      {eyebrow && (
        <p className="mb-2 text-[13px] font-medium uppercase tracking-widest text-subtle">{eyebrow}</p>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {actions && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap [&>*]:w-full sm:[&>*]:w-auto">
            {actions}
          </div>
        )}
      </div>
      {lede && <div className="mt-4 max-w-2xl text-base leading-relaxed text-muted">{lede}</div>}
    </header>
  )
}

// min-h-11 is 44px — the comfortable tap minimum. Most volunteers here are
// older and on a phone, often outdoors in a hurry, so nothing interactive is
// allowed to be smaller.
const BUTTON_BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2.5 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm'

const VARIANTS = {
  primary: 'bg-accent text-white hover:bg-accent-hover',
  secondary: 'border border-line-strong bg-surface text-foreground hover:bg-surface-muted',
  ghost: 'text-muted hover:bg-surface-muted hover:text-foreground',
  danger: 'border border-line-strong bg-surface text-danger hover:bg-danger-soft',
} as const

export type ButtonVariant = keyof typeof VARIANTS

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ComponentProps<'button'> & { variant?: ButtonVariant }) {
  return <button className={`${BUTTON_BASE} ${VARIANTS[variant]} ${className}`} {...props} />
}

export function ButtonLink({
  variant = 'primary',
  className = '',
  ...props
}: ComponentProps<typeof Link> & { variant?: ButtonVariant }) {
  return <Link className={`${BUTTON_BASE} ${VARIANTS[variant]} ${className}`} {...props} />
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-line bg-surface p-6 ${className}`}>{children}</div>
  )
}

export function Alert({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error'
  title?: string
  children: ReactNode
}) {
  const tones = {
    info: 'border-line-strong bg-surface-muted text-foreground',
    success: 'border-open/40 bg-open-soft text-foreground',
    warning: 'border-partial/40 bg-partial-soft text-foreground',
    error: 'border-danger/40 bg-danger-soft text-foreground',
  } as const

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-lg border px-4 py-3 text-base leading-relaxed ${tones[tone]}`}
    >
      {title && <p className="mb-1 font-semibold">{title}</p>}
      {children}
    </div>
  )
}

/** A labelled form control with inline validation messaging. */
export function Field({
  label,
  name,
  error,
  hint,
  required,
  children,
}: {
  label: string
  name: string
  error?: string
  hint?: ReactNode
  required?: boolean
  children: ReactNode
}) {
  const hintId = hint ? `${name}-hint` : undefined
  const errorId = error ? `${name}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  const control =
    describedBy && isValidElement(children)
      ? cloneElement(children as ReactElement<{ 'aria-describedby'?: string; 'aria-invalid'?: boolean }>, {
          'aria-describedby': [
            (children.props as { 'aria-describedby'?: string })['aria-describedby'],
            describedBy,
          ]
            .filter(Boolean)
            .join(' '),
          'aria-invalid': error ? true : (children.props as { 'aria-invalid'?: boolean })['aria-invalid'],
        })
      : children

  return (
    <div>
      <label htmlFor={name} className="block text-base font-medium">
        {label}
        {required && (
          <span aria-hidden className="ml-0.5 text-accent">
            *
          </span>
        )}
        {!required && <span className="ml-2 text-base font-normal text-subtle">optional</span>}
      </label>
      {hint && (
        <p id={hintId} className="mt-1 text-base leading-relaxed text-subtle">
          {hint}
        </p>
      )}
      <div className="mt-1.5">{control}</div>
      {error && (
        <p id={errorId} className="mt-1.5 text-base text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

export const INPUT_CLASS =
  'block min-h-12 w-full rounded-md border border-line-strong bg-surface px-3 py-2.5 text-base text-foreground placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 aria-[invalid=true]:border-danger'

/** Centered on desktop, full-screen sheet on a phone (see globals.css). */
export const SHEET_CLASS =
  'mobile-sheet w-[min(28rem,calc(100vw-2rem))] max-w-full rounded-lg border border-line bg-surface p-0 text-foreground shadow-lg backdrop:bg-black/40'

/** Coverage pill used on location lists and the admin board. */
export function CoverageBadge({ filled, total }: { filled: number; total: number }) {
  const tone =
    filled === 0
      ? 'border-line-strong bg-surface-muted text-muted'
      : filled >= total
        ? 'border-open/40 bg-open-soft text-open'
        : 'border-partial/40 bg-partial-soft text-partial'

  const label = filled >= total ? 'Full' : filled === 0 ? 'No sign-ups' : `${filled} of ${total}`

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[13px] font-medium ${tone}`}
    >
      {label}
    </span>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
    </div>
  )
}
