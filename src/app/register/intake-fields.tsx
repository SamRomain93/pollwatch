import Link from 'next/link'
import { BirthdateInput } from '@/components/birthdate-input'
import { Field, INPUT_CLASS } from '@/components/ui'
import { CONTACT_FIELDS, FIELD_LABELS, INTAKE_FIELDS, type IntakeField, type IntakeFormConfig } from '@/lib/policy/model'

const attributes: Partial<Record<IntakeField, React.InputHTMLAttributes<HTMLInputElement>>> = {
  street: { autoComplete: 'address-line1' }, apartment: { autoComplete: 'address-line2' },
  city: { autoComplete: 'address-level2' }, state: { autoComplete: 'address-level1', maxLength: 2 },
  postalCode: { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 10 },
  cellPhone: { autoComplete: 'tel', type: 'tel' },
}
const binary = new Set<IntakeField>(['servedBefore', 'cityManager', 'multiPollingPlaceManager'])

export function IntakeFields({ config, values = {}, errors = {}, editing = false, emailLocked = false, cities, onPhoneChange }: {
  config: IntakeFormConfig
  values?: Record<string, string>
  errors?: Record<string, string>
  editing?: boolean
  emailLocked?: boolean
  cities?: string[] | null
  onPhoneChange?: () => void
}) {
  return <>
    <input type="hidden" name="policyRevision" value={config.revision} />
    <div className="grid gap-5 sm:grid-cols-2">
      {(['firstName', 'lastName'] as const).map((key) => (
        <Field key={key} label={key === 'firstName' ? 'First name' : 'Last name'} name={key} required error={errors[key]}>
          <input id={key} name={key} autoComplete={key === 'firstName' ? 'given-name' : 'family-name'} maxLength={80} defaultValue={values[key]} required className={INPUT_CLASS} />
        </Field>
      ))}
    </div>
    <Field label="Email address" name="email" required error={errors.email} hint={emailLocked ? 'This address identifies the volunteer record and cannot be changed here.' : undefined}>
      <input id="email" name="email" type="email" autoComplete="email" maxLength={160} defaultValue={values.email} required readOnly={emailLocked} className={INPUT_CLASS} />
    </Field>
    {(editing ? CONTACT_FIELDS : INTAKE_FIELDS).map((key) => {
      const mode = config.fields[key]
      if (mode === 'hidden') return null
      const required = mode === 'required'
      const value = values[key] ?? ''
      return <Field key={key} name={key} label={FIELD_LABELS[key]} required={required} error={errors[key]} hint={key === 'birthdate' ? 'Month, day and four-digit year. Enter 01/02/1970 or 01021970 for January 2, 1970.' : undefined}>
        {key === 'birthdate' ? <BirthdateInput id={key} name={key} required={required} defaultValue={value} className={INPUT_CLASS} />
          : key === 'city' && cities?.length ? <select id={key} name={key} required={required} defaultValue={value} className={INPUT_CLASS}>
            <option value="">Select a city</option>
            {cities.map((city) => <option key={city}>{city}</option>)}
          </select>
          : binary.has(key) ? <YesNo name={key} required={required} value={value} />
            : <input id={key} name={key} required={required} defaultValue={value} className={INPUT_CLASS} {...attributes[key]} onChange={key === 'cellPhone' ? onPhoneChange : undefined} />}
      </Field>
    })}
  </>
}

export function IntakeAttestations({ config, values = {}, errors = {}, paper, smsChecked, onSmsChange }: {
  config: IntakeFormConfig
  values?: Record<string, string>
  errors?: Record<string, string>
  paper?: boolean
  smsChecked?: boolean
  onSmsChange?: (value: boolean) => void
}) {
  return <fieldset className="space-y-4 border-t border-line pt-4">
    <legend className="font-semibold">Eligibility and consent</legend>
    {paper && <p className="text-sm text-muted">Record only the volunteer’s own answers and explicit agreement to the current wording from their paper signup. If they did not agree, do not submit this form. SMS opt-in is not available here.</p>}
    <Check name="confirmedEligibility" label={config.eligibilityText} value={values.confirmedEligibility} required error={errors.confirmedEligibility} />
    {config.questions.map((question) => {
      const name = `question.${question.id}`
      const required = question.mode === 'required'
      if (question.kind === 'attest') return <Check key={name} name={name} label={question.label} required={required} value={values[name]} error={errors[name]} />
      return <Field key={name} name={name} label={question.label} required={required} error={errors[name]}>
        {question.kind === 'yes_no' ? <YesNo name={name} required={required} value={values[name]} />
          : <input id={name} name={name} required={required} maxLength={500} defaultValue={values[name]} className={INPUT_CLASS} />}
      </Field>
    })}
    <p className="text-sm text-muted">Registration does not itself confer official designation. Read the <Link className="underline" href="/privacy">privacy notice</Link> and <Link className="underline" href="/terms">terms</Link>.</p>
    <Check name="consent" label={config.registrationConsent} value={values.consent} required error={errors.consent} />
    {!paper && config.smsConsent && config.fields.cellPhone !== 'hidden' && (
      <div className="rounded-lg border border-line p-3">
        <Check name="smsConsent" label={config.smsConsent} checked={smsChecked} onChange={onSmsChange} error={errors.smsConsent} />
        <p className="mt-2 text-sm text-muted">Optional. This applies only to the cell number entered on this form. It is not required to register.</p>
      </div>
    )}
  </fieldset>
}

function YesNo({ name, required, value }: { name: string; required: boolean; value?: string }) {
  return <select id={name} name={name} required={required} defaultValue={value ?? ''} className={INPUT_CLASS}>
    <option value="">No answer</option><option value="yes">Yes</option><option value="no">No</option>
  </select>
}

function Check({ name, label, required, value, error, checked, onChange }: {
  name: string; label: string; required?: boolean; value?: string; error?: string; checked?: boolean; onChange?: (checked: boolean) => void
}) {
  return <div>
    <label className="flex min-h-11 items-start gap-3" htmlFor={name}>
      <input id={name} name={name} type="checkbox" required={required} className="mt-1 size-5 shrink-0 accent-[var(--accent)]"
        defaultChecked={checked === undefined ? value === 'on' : undefined} checked={checked}
        onChange={onChange ? (event) => onChange(event.target.checked) : undefined}
        aria-invalid={!!error} aria-describedby={error ? `${name}-error` : undefined} />
      <span>{label}{required && <span aria-hidden="true" className="ml-1 text-accent">*</span>}</span>
    </label>
    {error && <p id={`${name}-error`} className="text-sm text-danger">{error}</p>}
  </div>
}
