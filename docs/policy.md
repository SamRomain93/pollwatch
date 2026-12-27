# Intake, notices, and designation

## Set up a jurisdiction

Only countywide administrators can add volunteers from paper forms because duplicate checks cover the full roster. Regional captains can still edit records within their assigned scope. Forward paper submissions securely to an authorized administrator.

The standalone installation starts with **both intake paths closed**. The owner opens `/admin/policy` and names the jurisdiction and a monitored public contact email. “Statewide starter,” “Local jurisdiction starter,” and “Minimal / custom” are editable field visibility suggestions, not rules for a particular jurisdiction. Confirm requirements with the receiving election authority and obtain any review you need before opening. Nothing in the tool establishes eligibility or confers designation.

1. Select `hidden`, `optional`, or `required` for date of birth; each address part; phone; precinct; experience; and each recruiting interest. Name and email are always required. Ask only for fields you actually need. A precinct code and ZIP are strings, so leading zeroes are preserved.
2. Add up to 12 custom eligibility questions. Each has a stable key, prompt, visibility, and kind (affirmation, yes/no, or short text). Required affirmations must be affirmed. A required yes/no question accepts either explicit answer. Use a new key when a question’s meaning changes; past answers stay under the old key.
3. Enter the public privacy notice and terms, the required eligibility affirmation, and the required registration consent. Public notices display as plain text at `/privacy` and `/terms` after the owner marks the settings reviewed. Explain actual collection, retention, access, recipients and requests; the installation does not supply approved legal language.
4. Optionally supply SMS opt-in wording and show the cell phone field. SMS permission is separate, unchecked, and not needed to register. The submitted normalized U.S. number is recorded with the accepted SMS wording and server timestamp. A phone number without explicit agreement is not permission to text. Paper entry and import do not grant SMS permission. Changing or clearing the number in admin clears its old opt-in. This setting does not provision or authorize an SMS provider.
5. Mark the configuration reviewed, choose which intake paths to open, and save. Volunteer intake requires all required notices and consent statements; public registration also requires an open election. Paper signup and contact edits require enabled, reviewed volunteer intake but are not tied to an election. Minimal interest can be opened independently once the notice, terms, jurisdiction and contact are reviewed.

Each save creates a new policy revision. Open form tabs must be reloaded after a change, including a pause. Extra or hidden answers are not persisted. Existing records are not erased by a pause or changed visibility; apply your retention process separately. Duplicate registration and interest submissions do not overwrite earlier information or consent. The interest path accepts only name, email and explicit purpose-specific consent with a server submission time; it sends no confirmation and creates no account, shift or SMS subscription.

## Prepare designation files

Owner and Super Admin can open `/admin/designation` to choose a visible election, select and relabel approved columns, and set their numeric order. Each download includes actual assignments for that election, one row per assignment. Primary assignments are the default; opt in to include backups when appropriate. Visible historical or closed elections can be exported, but retired elections and unassigned volunteers are not included. Personal columns set to hidden in the current policy cannot be selected. Consent text, custom answers, email and phone do not appear in designation downloads. Neither CSV nor XLSX contains executable formulas from names, labels or other data. XLSX preserves numeric-looking strings as text; importing a plain CSV may require marking precinct and ZIP columns as text. Verify the receiving authority’s forms and minimize and protect local downloaded files.

## Invitations and registration

Before importing, check the original dated evidence for each contact, the organizer named, and the exact purpose. Never import an address without evidence of permission for these invitations. The application checks the CSV structure, dates and required text. It cannot determine whether the text actually grants permission or whether the person agreed. The confirming administrator attests to that review.

The [crew CSV](crew.md) imports contacts for invitations. It records the original invitation consent wording and timestamp. It does not register volunteers, establish eligibility or give permission to send texts. At confirmation, the app checks the preview, current policy, administrator permissions, consent and duplicates in one transaction. If the policy changed, preview the file again. Existing records stay intact.

After activation, invited contacts finish registration at `/availability`. The app checks that the election is open, keeps the verified email address and validates the current questions and consent. Administrators creating or editing individual records need `volunteers.write` and a current copy of the policy.

For [SMS reminders](delivery.md), the current policy must permit texting. The app requires consent for the exact number and checks STOP suppressions before sending. A phone number by itself is not permission.
