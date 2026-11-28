# Feature suggestion intake (Phase 2)

Visitors and signed-in members send free-text feature ideas from the support chat panel ("הצעת פיצ׳ר"). Each one is stored privately and announced to the team in Slack. There is no AI triage and no backlog yet (Phase 3); suggestions are read by hand from Firestore. Plan: `.claude/plans/25-11-26-Feature-Suggestions-Backlog-Changelog.md`.

## Switching it on

The feature is off until a person turns it on, with no deploy and no environment variable:

1. In the Firestore console create the document `runtimeSwitches/feedback` with the boolean field `enabled: true`.
2. Within 30 seconds every instance offers the form (the support chat reports the switch in `GET /api/support` as `feedback`) and `POST /api/feedback` accepts suggestions.

Off means: the document is missing, has no `enabled` field, `enabled` is anything but the boolean `true`, or Firestore cannot be read. While off the entry points are hidden and the endpoint answers 503 `FEATURE_OFF` before spending any budget. To stop it again set `enabled: false` or delete the document. Unlike `ai`, nothing in the app (budget guard included) writes this switch.

Slack: the card is posted only when the support Slack console is already configured (the same `SLACK_*` and `SUPPORT_SLACK_*` settings). Without them suggestions are still stored.

## What a suggestion goes through

`POST /api/feedback` (operation `feedback.submit`, `src/lib/security/operations.ts`): same origin, optional sign-in, restricted and suspended accounts refused, reCAPTCHA action `feedback_submit` (fails closed when the provider is down), then validation, then the budgets.

| Limit | Signed-in account | Guest (per client address) |
| --- | --- | --- |
| per 10 minutes | 3 | 2 |
| per day | 10 | 5 |
| site-wide | 100 accepted per hour, for everyone (`FEEDBACK_SITE_HOURLY_LIMIT` in `src/lib/feedback/service.ts`) | |

Budgets are spent only for requests that passed validation. Text is 10 to 2,000 characters, JSON body at most 8 KB, a honeypot field `website` must be empty, `page` is a pathname only. An identical retry (same client UUID and text) stores nothing new and returns 200; the same text again from the same author (account, or address for guests) is refused with 409 `DUPLICATE`.

## Data kept

Collection `productFeedback/{client UUID}`, Admin SDK only (client rules deny everything):

- `text` (raw suggestion), `textDigest`, `kind` (`feature`), `page`, `language` (`he` or `en`), `status` (`new`)
- `author`: `{ uid | null, kind: 'account' | 'guest' }`. No name.
- `notify`: `{ optedIn: true, email }`, present only when the person ticked "update me by email".
- `consent`: `{ version, at }`, the version of the consent line shown (`src/lib/feedback/shared.ts`).
- `createdAt`, `updatedAt`, `expiresAt` (18 months after creation).

Support collections written in the same transaction: `productFeedbackDigests/{hash}` (duplicate detection: a hash of author and normalised text, with its own `expiresAt`; the address is never stored), `productFeedbackLimits/site-hour` (the hourly counter), and one `supportSlackOutbox` job of type `feedback`.

Retention: raw text for 18 months. `expiresAt` is written now; the Firestore TTL policy on `productFeedback.expiresAt` and `productFeedbackDigests.expiresAt` is a Terraform change that belongs to Phase 3, so until then nothing deletes the rows automatically. Account deletion and data requests must cover `productFeedback` by `author.uid` (not wired yet; check the deletion path when Phase 3 builds).

## The Slack card

Plan 5.5 says nothing identifying leaves the private collections, so the card has no suggestion text either: a short id (first 8 characters), kind, signed in or guest, language, length, and the Firestore path to read the full text. No email, name or account id.

## Draft privacy paragraph (awaiting Or's approval)

Not published. It is not in the live legal pages; wording, date and placement are Or's call (decision D8).

> **הצעות לשיפור האתר.** כשאתם שולחים לנו הצעה לפיצ׳ר דרך צ׳אט התמיכה, אנחנו שומרים את תוכן ההצעה, ואם אתם מחוברים גם את מזהה החשבון שלכם. אם בחרתם לקבל עדכון כשההצעה עולה לאוויר, אנחנו שומרים גם את כתובת המייל שהזנתם, ומשתמשים בה רק לעדכון הזה. המטרה היא שיפור המוצר: הצוות קורא את ההצעות, ייתכן שנעזר בכלי בינה מלאכותית כדי לסווג אותן ולסכם אותן בלי פרטים מזהים, ונשתמש בסיכומים כדי לתעדף מה לבנות. הודעה על ההצעה, בלי תוכן ההצעה ובלי פרטים מזהים, נשלחת לצוות דרך Slack. השירותים שמעבדים את המידע בשמנו הם אלה שכבר מפורטים במדיניות זו (Google Cloud ו־Slack). את הטקסט הגולמי של ההצעה אנחנו שומרים עד 18 חודשים, ואחר כך הוא נמחק; הסיכומים נטולי הפרטים המזהים עשויים להישמר. מומלץ לא לכלול בהצעה פרטים אישיים או רגישים. אפשר לבקש עיון במידע או מחיקתו בפנייה אלינו.
