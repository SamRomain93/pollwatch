'use client'

import { useRef, type ComponentProps } from 'react'

import { formatBirthdateInput } from '@/lib/birthdate'

/**
 * Date of birth, typed on whatever keyboard the device offers.
 *
 * The number keypad a phone shows for a numeric field has no slash key, and a
 * volunteer wrote in to say the form would not let her type one — she could see
 * the numbers in the box and the form kept telling her there was no date. So
 * the slashes are inserted as the digits arrive, and the server reads a plain
 * run of digits as well for the browsers where this never runs.
 *
 * A typed slash is not lost, it is simply unnecessary: the digits are re-read
 * on every keystroke and the formatted value is what stays in the box.
 *
 * "Pick date" opens the device calendar (the same control a type=date field
 * uses) and writes mm/dd/yyyy back into the text box, so the keypad path and
 * the picker path submit the same value.
 */
export function BirthdateInput({
  className,
  onInput,
  id,
  ...props
}: ComponentProps<'input'>) {
  const field = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  function applyIso(iso: string) {
    const [year, month, day] = iso.split('-')
    if (!year || !month || !day || !field.current) return
    const formatted = formatBirthdateInput(`${month}${day}${year}`)
    field.current.value = formatted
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
          const formatted = formatBirthdateInput(target.value)
          if (formatted !== target.value) {
            target.value = formatted
            target.setSelectionRange(formatted.length, formatted.length)
          }
          onInput?.(event)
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
