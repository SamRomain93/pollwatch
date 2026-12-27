# Branding

The installer saves the public organization details with the first owner claim. The optional private recovery email is not used as a public address. Open **`/admin/brand`** as the installation owner. Changes apply to subsequent page renders and email deliveries. Text fields left blank use the deployment defaults; to reset an image, check **Remove current image** and save. The old `/admin/content` editor still controls page prose and the full Instructions document independently. Use `{term}` in the home heading, introduction, or slots note to insert the configured singular role, or `{Term}` to capitalize its first letter.

## Identity and assets

- Set the organization name, jurisdiction, two-letter state or region code, public email, optional phone (ten digits with area code, optionally prefixed by +1), and singular/plural volunteer role. Precinct lookup accepts HTTPS or `/contact`.
- Use a domain name such as `polls.example.test` for the public display label. This field does **not** set the app origin, redirect destinations, cookie settings, or links in transactional messages. Set the trusted deployment `SITE_URL` separately. The deployment time zone is also unchanged.
- For the palette, provide six-digit hex colors. Light mode needs a dark accent; dark mode needs a light accent. Both must meet WCAG AA contrast (4.5:1) against the site's applicable surfaces and filled-button text.
- Upload non-interlaced PNG files from your device. The logo may be at most 96 KiB and 1024 px on either side (up to 524,288 pixels total). The favicon may be at most 24 KiB and 128 px on either side. Files are structurally validated, decoded within limits, stripped of ancillary metadata and presented as inline PNG. SVGs, remote image URLs and other formats are not accepted.
- Optional Training text and an HTTPS link appear on public Instructions and the signed-in Field guide. Do not put confidential information in them. A configured public email also serves as the guide contact instead of the optional legacy `GUIDE_CONTACT` deployment setting.

## Confirmation and reminder wording

Subjects and messages are plain text. You can use `{{organization}}`, `{{term}}`, or `{{termPlural}}`; message text also supports `{{firstName}}`. Unknown placeholders are rejected. Empty fields retain the built-in wording.

- **Confirmation:** edit the subject and greeting paragraph text after the salutation. The username/password setup explanation, activation URL and expiration information are always included. Reset and activation recovery use their own fixed messages.
- **Reminder:** edit the subject prefix and opening message. The backup marker and backup safety instructions, shift date/time, location/address, role, election name, and My shifts link are retained. This setting does not change the reminder delivery schedule or SMS wording.

The website reads allowlisted private entries in `site_content`; no additional storage service or migration is required. Public identity is separate from trusted sender/provider credentials and host configuration. Back up the database to keep the saved profile and images.

## Integration contract

Server-rendered pages use `await getBrand()` from `@/lib/brand`. The central email transport calls `await brandMessage(message)` from `@/lib/brand/mail` **before** validation and provider mapping. The synchronous built-in email constructors carry the render recipe; registration confirmation and retry (`confirmationEmail`) and the cron reminder (`reminderEmail`) need no separate body wiring. Raw messages and recipient addresses are unchanged. A public contact edit does not reroute private operational notifications. Authentication and assignment links come from their existing trusted call sites. If confirmation delivery is uncertain, the saved registration notice uses `confirmationOnTheWay(brand)` with the current public contact or the reviewed policy contact. See [mail settings](email.md) for the separate private alert destination.
