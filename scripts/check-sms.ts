import './local-env'
import { smsTransport } from '../src/lib/notify/sms-api'

// A pure configuration check. Never print credentials, destination or payload.
const sms = smsTransport()
if (sms) {
  console.log(`SMS ${sms.format} request configured. Outbound ${process.env.SMS_ENABLED === 'true' ? 'enabled' : 'disabled'}. No network call. Verify consent and inbound STOP separately.`)
} else if (process.env.SMS_ENABLED !== 'true' && !['SMS_API_URL', 'SMS_API_KEY', 'SMS_API_CONFIG', 'SMS_FROM', 'SMS_STOP_WEBHOOK_SECRET'].some(k => process.env[k])) {
  console.log('SMS disabled. No provider configured.')
} else {
  console.error('Check the SMS endpoint, credentials, sender, STOP key and mapping. See docs/delivery.md.')
  process.exitCode = 1
}
