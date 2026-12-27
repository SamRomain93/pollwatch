import { ButtonLink, PageHeader, PageShell } from '@/components/ui'

export default function NotFound() {
  return (
    <PageShell width="narrow">
      <PageHeader
        title="Page not found"
        lede="That link may be out of date, or the location may have been renamed."
      />
      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/polling-locations">Browse polling locations</ButtonLink>
        <ButtonLink href="/" variant="secondary">
          Go home
        </ButtonLink>
      </div>
    </PageShell>
  )
}
