'use client'

import { useRef, type ComponentProps } from 'react'

import { formatBirthdateInput } from '@/lib/birthdate'

/** Accept keypad digits, explicit separators, autofill and the native date picker. */
export function BirthdateInput({
  className,
  onInput,
  onBlur,
  id,
  ...props
}: ComponentProps<'input'>) {
  const field = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  function applyIso(iso: string) {
    const [year, month, day] = iso.split('-')
    if (!year || !month || !day || !field.current) return
    field.current.value = `${month}/${day}/${year}`
    field.current.dispatchEvent(new Event('input', { bubbles: true }))
  }

  return (
    <div className="flex items-stretch gap-2">
      <input
        ref={field}
        id={id}
        inputMode="numeric"
        placeholder="mm/dd/yyyy"
        autoComplete="bday"
        className={`min-w-0 flex-1 ${className ?? ''}`}
        onInput={(event) => {
          const target = event.currentTarget
          // Do not turn a partial digit run into explicit month/day boundaries.
          // The next key might be a slash, or the user might be typing an ISO date.
          if (/^\d{8}$/.test(target.value)) target.value = formatBirthdateInput(target.value)
          onInput?.(event)
        }}
        onBlur={(event) => {
          const target = event.currentTarget
          if (/^\d{5,7}$/.test(target.value) || /[/\s.-]/.test(target.value)) {
            target.value = formatBirthdateInput(target.value)
          }
          onBlur?.(event)
        }}
        {...props}
      />
      <div className="relative shrink-0">
        <span className="inline-flex min-h-12 items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-base font-medium text-foreground">
          Pick date
        </span>
        {/*
          Laid over the label so a tap opens the device calendar directly.
          showPicker() is unreliable on a clipped input, and iOS needs a real
          type=date control to present its wheel.
        */}
        <input
          ref={picker}
          type="date"
          aria-label="Choose date of birth from the calendar"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          onChange={(event) => {
            if (event.currentTarget.value) applyIso(event.currentTarget.value)
          }}
        />
      </div>
    </div>
  )
}
