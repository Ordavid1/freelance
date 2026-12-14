# Email and password sign-in, merged with Google accounts (14-12-26)

Requested by Or on 14 Dec 2026 in the "Manage feature backlog" thread:
"another sign in option, a standard email and password ... besides Google. Secured ... it needs to
recognize an existing Google Auth account ... merge the options into one account if exists."

Status: APPROVED by Or 14 Dec 2026 14:52 Israel ("Confirm by email without Google is good idea"): merge by Google popup or emailed link, password rules 10+ with lower, upper, number, symbol. Build handed to a coding thread.
Backlog item: `productBacklog/c645ad647b9f14b29acf` (hidden, Or's own request). Size: **L**. Risks: auth, legal, infra.

## 1. What exists today (read 14 Dec from main 4e11bd3, live config read-only)

- Client: `signInWithPopup(GoogleAuthProvider)` in `src/components/sign-in-form.tsx` (/signin) and
  `src/components/auth-control.tsx` (header). Then `getIdToken(true)`, `POST /api/auth/session` with the
  `fz_csrf` token. Client persistence is in memory and the client signs out right after the session is set.
- Server: `src/app/api/auth/session/route.ts` POST checks `verifyIdToken(token, true)`,
  **`sign_in_provider === 'google.com'` (rejects anything else)**, `email_verified`, `auth_time` within 5 min,
  then `createSessionCookie` (5 days) into `__Host-fz_session`. GET has the same Google-only check, and so does
  `getCurrentUser()` in `src/lib/auth/session.ts`. Every route goes through `route(opId, …)` (policy layer).
- Live Identity Platform (`identitytoolkit admin/v2 …/config`, read 14 Dec):
  - Email/password provider: **enabled**, password required. Google provider: enabled.
  - Email enumeration protection: **on**. Password policy: **none**. reCAPTCHA for password sign-in: **none**. MFA: off.
  - Authorized domains include `localhost`.
  - Auth emails: Firebase default sender, action links to `freelance-514118.firebaseapp.com/__/auth/action`.
- Users: 61, all Google-only, all verified. No password accounts exist yet.
- Terraform (`infra/terraform/main.tf`, `google_identity_platform_config.default`) says `email.enabled = false`.
  Merged PR #109 is not applied. Applying it as written would switch this feature off, so the Terraform
  copy has to say `enabled = true` before anyone applies it.
- Legal: `/privacy` already describes passwords, verification and reset emails "sent by Google". The sign-in
  form's note says entry is "through a Google account only". `/terms` says "Google sign-in, if offered".

## 2. The merge rule: one person, one account (one Firebase uid per email)

Identity Platform keeps "one account per email". All flows below end on the **same uid**, so profile,
projects, membership and messages stay together. A password is added to an account only after the person
proves they own the email.

| Situation | What happens |
|---|---|
| New email, signs up (name and email only, no password field) | Account created WITHOUT a password, unverified. One email from our sender with a "set your password" link (a password-reset link on that uid, shown on /auth/action as `flow=signup`). Redeeming it sets the chosen password under the policy, marks the address verified and revokes tokens, then signs the person in: proving the mailbox and choosing the password are one step, so nobody can pre-register an address with a password they know. No session before that. Signing up again for an unfinished account resends the link (per-mailbox mail limit applies). |
| Google user wants a password too | From account settings: fresh Google sign-in, then `linkWithCredential(EmailAuthProvider)`. Same uid, email already verified by Google. |
| Google user fills the sign-up form with the same email (revised 14 Dec 14:51, Or) | The form says a Google account with this email was found and offers two ways to merge, both ending on the same uid: (a) "Confirm with Google" (one popup, then `linkWithCredential(EmailAuthProvider)` with the typed password, kept only in the browser); (b) "Confirm by email" for people who cannot get into Google (for example stuck on Google's SMS 2-step): we email a one-time link from our sender, and the person sets the password on our /auth/action page (password-reset code on the existing uid). Then Or's note is shown: "your account has been connected to a previously Google-signed account and a password has been added for future alternative sign-in." A password is never attached before one of these proofs. A separate standalone account with the same email is not offered: it needs the project-wide "multiple accounts per email" setting, which splits a person's data across two accounts for every user. |
| Forgot password | Same reset link; works for both password and Google accounts. |
| Password user later clicks Google with the same email | Firebase signs into the same uid. If the password was never verified, Google sign-in removes it (Firebase's protection against someone pre-registering your address). |
| Google sign-in fails with "account exists with different credential" (non-Gmail Google Workspace address) | Ask for the password, sign in, then link the pending Google credential. Same uid. |

## 3. Security requirements

1. Verified email required for a session (server already checks `email_verified`; keep it for every provider).
2. Provider allow-list in one place: `google.com` and `password`, shared by session POST, GET and `getCurrentUser()`.
   No more inline string checks.
3. Registration through our server (`POST /api/auth/password/register`, new opId): Admin SDK `getUserByEmail`,
   then `createUser` (no password) or the existing-account email. Same response either way (no enumeration). reCAPTCHA
   (our existing Enterprise key, action `auth_register`), per-IP anonymous limit and burst limit.
4. Password sign-in: Identity Platform reCAPTCHA Enterprise protection for email/password (ENFORCE), plus
   our existing per-IP limits on the session route.
5. Password policy in Identity Platform (Or, 14 Dec): at least 10 characters with at least one lowercase letter,
   one uppercase letter, one number and one symbol, ENFORCE on sign-up and change; the form shows the four rules
   live under the line "We care about your information online" (Hebrew copy in the build), where the password is chosen: the /auth/action set-password step and add/change password (not at sign-up, which has no password field).
6. Fresh login for sensitive steps: keep the 5-minute `auth_time` rule; adding a password needs a fresh Google sign-in.
7. Sign-up (set your password), merge and reset emails go through **Resend from our domain** (Admin SDK `generatePasswordResetLink` only; there is no separate verification mail or route), Hebrew templates, and the action link lands on our own page
   (`/auth/action`) that calls `verifyPasswordResetCode` and our server's reset route. Firebase's default sender is not used.
8. Session cookie, revocation denylist, CSRF and logout stay as they are. Password change or reset revokes refresh
   tokens (`revokeRefreshTokens`) so other sessions end.
9. Error messages never say whether an email is registered ("email or password incorrect").
10. Audit: sign-up, verification, password set/reset and link events logged without the email in clear text.

## 4. Product surface

- /signin and the header: Google button stays first; below it "or with email": email, password, sign in,
  "create account", "forgot password". Sign-up asks for full name (needed for the Resend audience contact
  that Google normally supplies).
- Account settings: "Sign-in methods" shows Google and Password, with "Add password" / "Change password".
  Lives next to membership settings (exact place decided in the build by reading the workspace).
- Analytics: `sign_up` / `login` GA4 events with `method: password` next to the Google ones.
- Changelog entry (`src/lib/changelog/entries.ts`).

## 5. Infra (needs Or's yes; done by gcloud/REST, then mirrored in Terraform, no blanket apply)

1. Keep the email/password provider on; Terraform `enabled = true` (fixes the conflict with PR #109).
2. Password policy: min length 10 + lowercase + uppercase + number + symbol, ENFORCE.
3. reCAPTCHA Enterprise for email/password provider: ENFORCE (Identity Platform managed keys).
4. Authorized domains: removing `localhost` stays with the security thread; it does not affect this feature.

## 6. Legal (needs Or's approval of exact wording, legal date bump)

- Sign-in form note: replace "Google only" with "Google account or email and password".
- /privacy: verification and reset emails are now sent by us through Resend (not "by Google"); password stored
  hashed by Google Identity Platform, never by us.
- /terms: keeping login details secret already covered; add "email and password" next to Google.

## 7. Build shape

L item: code-explorer + code-reviewer agents, Sonnet codes. Slices: (a) provider allow-list + session route +
tests; (b) register/action/reset routes + Resend templates; (c) UI on /signin, header and settings;
(d) legal + changelog. Ships behind a runtime switch `runtimeSwitches/passwordSignIn` (missing = off), turned on
after the live check, like the votes feature.

Tests: provider allow-list, unverified rejection, register same-response for existing/new email, limits,
link flows with fake Firebase, opId registry coverage tests updated.

## 8. Open choices for Or

- Approve the build (this plan) including the three infra settings in section 5.
- Wording of the legal changes (sent as a card before switch-on).

## 9. Log

- 14 Dec 2026: plan written, backlog item created (hidden), sent to Or for approval.
- 14 Dec 2026 14:47 Israel: Or added the four character rules and asked that the sign-up form attach a password to an
  existing Google account with a confirmation message. Revised: one Google popup confirms ownership before attaching.
- 14 Dec 2026 14:51 Israel: Or asked about a standalone account when the person does not confirm with Google (a user is stuck on Google's SMS 2-step). Proposed instead: a second merge path by emailed link; standalone same-email accounts would need multiple-accounts-per-email for the whole project.
- 14 Dec 2026: build started on branch claude/project-thread-ogj3h6 behind runtimeSwitches/passwordSignIn
- 14 Dec 2026 review fix: account pre-hijacking. Sign-up with a password in the form let anyone register a victim's address with a password they know, and the victim's verification click then verified it. Fixed at the root: sign-up collects name and email only, the account is created without a password, and the password is chosen through the emailed link (`/auth/action?flow=signup`), which also proves the mailbox. The separate verification mail and the resend-verification route are removed (a repeated sign-up resends the link).
