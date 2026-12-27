'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { updateContent } from '@/app/admin/actions'
import { Alert, Button, Card, INPUT_CLASS } from '@/components/ui'
import type { ContentKey } from '@/lib/content-defaults'

export function ContentEditor({
  contentKey,
  label,
  help,
  value,
  edited,
  multiline,
}: {
  contentKey: ContentKey
  label: string
  help: string
  value: string
  edited: boolean
  multiline: boolean
}) {
  const router = useRouter()
  const [draft, setDraft] = useState(value)
  const [pending, startTransition] = useTransition()
  const [notice, setNotice] = useState<string | null>(null)

  const dirty = draft !== value

  function save(next: string) {
    startTransition(async () => {
      const result = await updateContent({ key: contentKey, value: next })
      setNotice(result.message ?? (result.ok ? 'Saved.' : 'That did not save.'))
      if (result.ok) router.refresh()
    })
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{label}</h2>
        {edited && (
          <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs text-muted">
            Edited — differs from the original
          </span>
        )}
      </div>

      <p className="text-sm text-muted">{help}</p>

      {multiline ? (
        <textarea
          value={draft}
          rows={18}
          onChange={(event) => setDraft(event.target.value)}
          className={`${INPUT_CLASS} font-mono text-base md:text-sm`}
        />
      ) : (
        <textarea
          value={draft}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          className={INPUT_CLASS}
        />
      )}

      {notice && <Alert tone="success">{notice}</Alert>}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={pending || !dirty} onClick={() => save(draft)}>
          {pending ? 'Saving…' : 'Save'}
        </Button>

        {edited && (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              // Clearing the stored value restores whatever ships in the repo,
              // rather than saving an empty string over the page.
              setDraft('')
              save('')
            }}
          >
            Restore the original
          </Button>
        )}

        {dirty && <span className="text-xs text-subtle">Unsaved changes</span>}
      </div>
    </Card>
  )
}
