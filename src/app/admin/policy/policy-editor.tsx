'use client'

import Link from 'next/link'
import { useActionState, useRef, useState } from 'react'
import { Alert, Button, Card, INPUT_CLASS } from '@/components/ui'
import {
  createDraft, FIELD_LABELS, INTAKE_FIELDS, MAX_QUESTIONS, MODES, PRESETS, QUESTION_KINDS,
  type FieldMode, type IntakeField, type IntakeQuestion, type PolicyDraft,
} from '@/lib/policy/model'
import { saveIntakePolicy } from './actions'

type TextKey = 'privacyNotice' | 'terms' | 'eligibilityText' | 'registrationConsent' | 'smsConsent'
const copyFields: { key: TextKey; label: string; hint: string; max: number }[] = [
  { key: 'privacyNotice', label: 'Public privacy notice', hint: 'Describe the information collected, who uses and receives it, hosting and message providers, retention, and how people can request changes or removal. Include the interest and registration paths you actually use.', max: 12_000 },
  { key: 'terms', label: 'Public terms', hint: 'Describe the service, official designation limits, user responsibilities, and any active communications program. Do not claim approval you have not received.', max: 12_000 },
  { key: 'eligibilityText', label: 'Required eligibility attestation', hint: 'Use a first-person statement of the eligibility criteria you verified for this jurisdiction.', max: 300 },
  { key: 'registrationConsent', label: 'Required registration consent', hint: 'Use a first-person statement about how registered volunteer information will be used, including relevant email and designation paperwork.', max: 2000 },
  { key: 'smsConsent', label: 'Optional SMS opt-in wording', hint: 'Leave blank to hide SMS opt-in. If collecting this permission, supply accurate sender, purpose, frequency, rates, opt-out/help and applicable policy disclosures. This does not enable or provision a text provider.', max: 2000 },
]

export function PolicyEditor({ draft, revision }: { draft: PolicyDraft; revision: string | null }) {
  const [state, save, pending] = useActionState(saveIntakePolicy, {})
  const [values, setValues] = useState(draft)
  const nextQuestion = useRef(values.questions.length)
  const [questions, setQuestions] = useState(() => draft.questions.map((question, row) => ({ ...question, row })))
  function change<K extends keyof PolicyDraft>(key: K, value: PolicyDraft[K]) {
    setValues((current) => ({ ...current, [key]: value }))
  }
  function changeQuestion<K extends keyof IntakeQuestion>(row: number, key: K, value: IntakeQuestion[K]) {
    setQuestions((current) => current.map((question) => question.row === row ? { ...question, [key]: value } : question))
  }
  const changeMode = (field: IntakeField, mode: FieldMode) => setValues((current) => ({ ...current, fields: { ...current.fields, [field]: mode } }))

  return <form action={save} className="space-y-6">
    {state.message && <Alert tone={state.ok ? 'success' : 'error'}>{state.message}</Alert>}
    <fieldset className="space-y-6" disabled={pending}>
      <legend className="sr-only">Intake policy settings</legend>
      <input type="hidden" name="policyRevision" value={revision ?? ''} />
      <Card className="space-y-4">
        <h2 className="font-semibold">Jurisdiction and contact</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Jurisdiction <input name="jurisdiction" maxLength={160} value={values.jurisdiction} onChange={(e) => change('jurisdiction', e.target.value)} className={INPUT_CLASS} /></label>
          <label>Public policy contact email <input name="contactEmail" type="email" maxLength={254} value={values.contactEmail} onChange={(e) => change('contactEmail', e.target.value)} className={INPUT_CLASS} /></label>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <label>Starter preset <select name="preset" value={values.preset} onChange={(e) => change('preset', e.target.value as PolicyDraft['preset'])} className={INPUT_CLASS}>
            {Object.entries(PRESETS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <Button type="button" variant="secondary" onClick={() => setValues((current) => ({ ...current, fields: createDraft(current.preset).fields, reviewed: false, registrationOpen: false, interestOpen: false }))}>Apply suggested fields</Button>
        </div>
        <p className="text-sm text-muted">Starters only suggest field visibility. They are not legal advice, official eligibility rules, or designation forms. Applying one pauses both intake paths in the draft and leaves your notices and questions unchanged.</p>
      </Card>
      <Card className="space-y-4">
        <h2 className="font-semibold">Field visibility</h2>
        <p className="text-sm text-muted">Volunteer name and email are always required. Hidden fields are not stored on new submissions; hiding a field does not delete historical records. Phone number alone never grants SMS consent.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {INTAKE_FIELDS.map((field) => <label key={field}>{FIELD_LABELS[field]}
            <select name={`field.${field}`} value={values.fields[field]} onChange={(e) => changeMode(field, e.target.value as FieldMode)} className={INPUT_CLASS}>
              {MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
            </select>
          </label>)}
        </div>
      </Card>
      <Card className="space-y-4">
        <h2 className="font-semibold">Custom eligibility questions</h2>
        <p className="text-sm text-muted">A required affirmation must be checked. A required yes/no question requires an answer, not necessarily “yes”. Use stable keys; create a new key if the meaning changes. Do not request identity document numbers, credentials, or other information you do not need.</p>
        {questions.map((question, index) => <fieldset key={question.row} className="space-y-3 rounded-lg border border-line p-4">
          <legend className="text-sm">Question {index + 1}</legend>
          <label className="block">Prompt <input name={`question.${index}.label`} value={question.label} onChange={(e) => changeQuestion(question.row, 'label', e.target.value)} maxLength={300} required className={INPUT_CLASS} /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>Stable key <input name={`question.${index}.id`} value={question.id} onChange={(e) => changeQuestion(question.row, 'id', e.target.value)} pattern="[a-z][a-z0-9_\-]{0,39}" maxLength={40} required className={INPUT_CLASS} /></label>
            <label>Answer kind <select name={`question.${index}.kind`} value={question.kind} onChange={(e) => changeQuestion(question.row, 'kind', e.target.value as IntakeQuestion['kind'])} className={INPUT_CLASS}>
              {Object.entries(QUESTION_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label>Visibility <select name={`question.${index}.mode`} value={question.mode} onChange={(e) => changeQuestion(question.row, 'mode', e.target.value as FieldMode)} className={INPUT_CLASS}>
              {MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
            </select></label>
          </div>
          <Button type="button" variant="secondary" onClick={() => setQuestions((current) => current.filter((item) => item.row !== question.row))}>Remove question {index + 1}</Button>
        </fieldset>)}
        <Button type="button" variant="secondary" disabled={questions.length >= MAX_QUESTIONS} onClick={() => {
          const row = nextQuestion.current++
          setQuestions((current) => [...current, { row, id: '', label: '', mode: 'optional', kind: 'text' }])
        }}>Add a question</Button>
      </Card>
      <Card className="space-y-5">
        <h2 className="font-semibold">Notices and consent</h2>
        {copyFields.map(({ key, label, hint, max }) => <label key={key} className="block">
          <span className="font-medium">{label}</span><span className="mb-1 block text-sm text-muted">{hint}</span>
          <textarea name={key} maxLength={max} rows={max > 2000 ? 7 : 3} value={values[key]} onChange={(e) => change(key, e.target.value)} className={INPUT_CLASS} />
        </label>)}
        <p className="text-sm"><Link className="underline" href="/privacy">View privacy notice</Link> · <Link className="underline" href="/terms">View terms</Link></p>
      </Card>
      <Card className="space-y-4">
        <h2 className="font-semibold">Review and open</h2>
        {([['reviewed', 'I reviewed the notices, the jurisdiction’s requirements, and the data collected.'],
          ['registrationOpen', 'Enable full volunteer intake (including paper signup and contact edits).'],
          ['interestOpen', 'Open the separate minimal interest list (name, email, explicit interest consent and time only).']] as const).map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-start gap-3"><input type="checkbox" name={key} checked={values[key]} onChange={(e) => change(key, e.target.checked)} className="mt-1 size-5 shrink-0" />{label}</label>
        ))}
      </Card>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save intake policy'}</Button>
    </fieldset>
    {state.message && !state.ok && <Alert tone="error">{state.message}</Alert>}
  </form>
}
