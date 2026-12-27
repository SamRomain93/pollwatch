import { Card } from '@/components/ui'

/** Both surfaces share one plain-text training blurb and vetted HTTPS link. */
export function Training({ text, url }: { text: string; url: string }) {
  if (!text && !url) return null
  return (
    <Card className="mb-8">
      <h2 className="text-lg font-semibold">Training</h2>
      {text && <p className="mt-2 whitespace-pre-wrap text-muted">{text}</p>}
      {url && <a href={url} className="mt-2 inline-flex min-h-11 items-center text-accent underline underline-offset-4">Open training materials</a>}
    </Card>
  )
}
