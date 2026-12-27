# Interest is not registration

Abuse prevention is separate from enrollment. A request can leave a normalized email identifier and a hashed IP address even if no interest record was saved. Attempts expire from the budget after one hour. The next reservation or authorized retention job removes expired attempts. Schedule the [retention job](operating.md#retention-and-removal) hourly so idle or closed lists also get cleaned up. Without either event, expired entries remain stored.

Interest starts closed. After an owner reviews the privacy policy and explicitly enables interest at `/admin/policy`, `/interest` accepts a first name, last name and email with an initially unchecked consent box. When no active election accepts shifts, the same option is available to anonymous visitors to `/register` only if interest is enabled. Sign-in remains available to returning volunteers.

The server normalizes the email address, reserves the submission budget in a transaction, then records the original name, normalized email, exact purpose text and database time in `poll_watcher_interests`. A repeated address gets the same reply without modifying the original row. Throttling and database failures must not produce a successful save. The attempt log includes an email identifier and a hashed IP address. Treat both tables as sensitive.

Submitting this form does **not** create a volunteer profile, credential, activation token, shift, designation or training record. It does not send email or SMS. The address is unverified. The consent is not general marketing permission. Do not import it automatically into a volunteer roster or mailing list.

Only an owner or super administrator with `users.manage` may review or export the list at `/admin/interests`. Scope for captains is not sufficient. Restrict exported copies, honor removal requests and suppression rules, and decide what to do with old records when the purpose changes. The sample notice is not a retention policy. Deactivating a cycle does not delete personal information.

## Regression checks

See [contributing](../CONTRIBUTING.md) for the disposable database setup. The native tests check duplicate preservation, concurrent limits, failures reading the budget, no changes to accounts or assignments, and direct browser-role access denial. The tests temporarily modify the attempt table. Never run them in a database that contains operational records.
