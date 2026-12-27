// Package only files actually reviewed in a clean index. No .env, Git history or working directory copies.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const clean = () => {
  if (git('status', '--porcelain') || git('rev-parse', '--show-prefix'))
    throw Error('Run at the root of a clean, reviewed checkout.')
}
clean()
const ref = git('rev-parse', 'HEAD^{tree}')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(version) || process.argv.length !== 2)
  throw Error('Expected a stable package version and no arguments.')
const name = `pollwatcher-${version}`
execFileSync('npm', ['run', 'release:verify'], { stdio: 'inherit', timeout: 900000 })
clean()
if (git('rev-parse', 'HEAD^{tree}') !== ref) throw Error('The verified tree changed.')
const data = execFileSync('git', ['archive', '--format=zip', `--prefix=${name}/`, ref], {
  maxBuffer: 64 * 1024 * 1024,
})
writeFileSync(`../${name}.zip`, data, { flag: 'wx', mode: 0o600 })
console.log(`${createHash('sha256').update(data).digest('hex')}  ../${name}.zip`)
