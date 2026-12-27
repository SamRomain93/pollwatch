import './local-env'
import { emailSetup, isMailbox, sendEmail } from '../src/lib/notify/email'

async function main() {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--send' || !isMailbox(args[1])))
    throw new Error('Usage: npm run email:check [-- --send one-mailbox]')
  const report = emailSetup()
  if (!report.ok) throw new Error(report.detail)
  console.log(`${report.provider}: ${report.detail}`)
  if (report.provider !== 'console')
    console.log(`File attachments: ${report.attachments ? 'configured' : 'not mapped'}.`)
  if (!args.length) {
    console.log('Dry run. No network requests.')
    return
  }
  if (report.provider === 'console')
    throw new Error('Select a network provider before requesting a test delivery.')
  const text = 'This is a PollWatcher email settings test. No account or sign-up was created.'
  const result = await sendEmail(
    { to: args[1], subject: 'PollWatcher email check', html: `<p>${text}</p>`, text },
    { maxAttempts: 1 },
  )
  if (!result.ok)
    throw new Error(
      'The test request failed. Check the configuration and provider dashboard before retrying.',
    )
  console.log(
    'One test accepted by the provider. Check the receiving mailbox; acceptance is not delivery.',
  )
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
