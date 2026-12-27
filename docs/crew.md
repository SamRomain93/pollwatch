# Crew operations

`/admin/crew` is county-wide and requires `users.manage`. Changing an account's role or revoking its session applies to its next page or form request. A closed collection policy makes these screens read-only.

## Import a consented roster

1. Export UTF-8 CSV with the exact header below and at most 100 contacts/80 KB. Supply each person's original timestamp with a UTC offset and exact wording agreeing to email invitations from this organizer. CSV quoting supports commas, line breaks and escaped quotes. Do not upload contact lists, interest-only consent, SMS consent or eligibility paperwork.
2. Preview. Check the listed contacts and source wording. Invalid rows, addresses repeated anywhere in the file and emails already belonging to volunteers or accounts are skipped. Fix duplicate rows in the source and create a fresh preview if needed.
3. Attest and confirm within 15 minutes. The single-use receipt is linked to your account, the intake-policy revision, the reviewed CSV and the ready row numbers. If the policy changes, preview the file again. If collection closes or you lose county crew access, confirmation is blocked. Existing addresses are checked again and never updated by this importer.

```csv
first_name,last_name,email,consent_at,consent_text
Pat,Example,pat@example.test,2026-08-01T13:30:00Z,"I agree that Example Organizer may email me account or election invitations for poll watching."
```

Import stores a minimal volunteer contact and their original permission to email invitations to that address. It does not collect registration answers, record registration consent or mark eligibility confirmed, even if the current registration policy requires more information. It never sends mail or creates logins, credentials, shifts or SMS consent. Admin Activity records previews, confirmations and each created contact by record ID without exposing CSV contents. Store source files under your organization's retention policy; the app does not archive the upload itself.

## Invite volunteers

Choose an active, upcoming election, select up to 25 eligible contacts on the roster page, and confirm before sending. Imported contacts are eligible only with an explicit email-invitation consent receipt. Registered volunteers can explicitly opt in or out in `/availability`. The interest form, ordinary registration consent and SMS consent do not confer invitation opt-in. An inactive account, active confirmation link, existing invite attempt, email suppression, collision with another account or election-specific disqualification can block sending.

New recipients receive the normal volunteer **Activate** link (seven days); existing active recipients receive a link to **My availability** without a token. Activation creates only a standard volunteer login. Imported recipients then complete their own registration in **My availability** using their verified email. The invitation ledger is separate from registration confirmation retries. Reservations are once per election: a failed or unknown transport outcome is not automatically retried, to avoid duplicate mail. Check Activity and contact the volunteer through an authorized channel if necessary. Provider acceptance is not delivery. Console mode is reported as simulated.

## Qualification and attendance

Use **Review** on a roster record or attendance entry, then select an election. Record training, mark approval, and record issuance only after genuine registration and verification. Issuance means credentials were issued elsewhere; this screen does not generate designation paperwork. Declining revokes issued credentials for that election. Revoking credentials does not silently remove existing assignments; review affected coverage.

After the shift starts, mark **Check in** or **Mark no-show**. A no-show stays in history, frees the assignment's seat and requests vacancy filling. If that step fails, **Retry vacancy fill** rechecks without recording another no-show. **Reopen attendance** corrects a prior decision: restoring a no-show to pending requires current qualification and a seat that was not filled. The per-person history includes current and past election qualification, availability, assignments and cancellations. A status replaced by reopening remains in Admin Activity, not as a duplicate assignment.

## Volunteer self-service and verification

`/availability` requires an active volunteer login. To finish registration, verify your email and use the same current policy form and notices as public registration while an election is open. Your verified email stays unchanged. The policy decides which fields to collect; neither address, birthdate, nor voter residency is assumed or independently required to complete registration. Finishing registration does not grant, change, or restore invitation permission.

Use the organization's local time zone and election voting dates; separate windows cannot overlap or span midnight. Removing all windows and saving clears upcoming availability, not old windows or booked shifts. The page also shows the volunteer's own assignment and cancellation history.
