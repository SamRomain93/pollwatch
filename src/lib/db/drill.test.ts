import { expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'

it('provides an isolated no-target backup/restore drill in the release scripts', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(pkg.scripts['db:drill']).toBe('node scripts/qa-postgres.mjs')
  expect(existsSync('scripts/qa-postgres.mjs')).toBe(true)
})
