# Ideas screen with thumbs-up in the support chat

Date: 04-12-26. Status: **approved by Or 04-12-26** on the decision card ("Approve: signed-in users only"); building. Backlog item `productBacklog/387e7eb8d9b7dd19ee11` (size L, risk `legal`, `hidden: true`). Thread: "Manage feature backlog".

Parent plan: `25-11-26-Feature-Suggestions-Backlog-Changelog.md` (5.4 vote stuffing: one count per author, members apart; 6.3 backlog order; 9 "public roadmap or voting" was listed as later). This plan moves voting forward at Or's request.

Evidence labels as in the parent plan: **[V]** verified in the repo, **[I]** inference or recommendation.

---

## 1. What was asked (Or, 04-12-26)

1. Tapping **"הצעת פיצ׳ר"** in the chat no longer opens the writing form directly. An intermediate screen first lists the features already suggested (short, from the backlog) with a 👍 to support each.
2. The 👍 count is shown on the feature's row of the backlog board, so Or sees public opinion.
3. The 👍 count reorders features **of the same size**: of two L items, the one with more 👍 comes first.

Decisions taken on 04-12-26:

| # | Decision | Taken |
| --- | --- | --- |
| V1 | Who may vote | **Signed-in accounts only** (Or, decision card). Guests see the list and the counts; a 👍 asks them to sign in. |
| V2 | Counts visible to visitors | Yes (default stated to Or before approval). |
| V3 | Which items are public | Open statuses `candidate`, `proposed`, `approved`, `building`, **sized by Claude** (`effort.size`) and not `hidden`. Claude's sizing in the sync is the review gate, so nothing a visitor wrote is shown unreviewed. |
| V4 | Rollout | Ships **off** (`runtimeSwitches/feedbackVotes`). On only after Or approves one privacy sentence; the `/privacy` paragraph and the changelog entry go in that go-live PR, so the changelog never announces a feature that is off. |

## 2. What the repo gives us [V]

| Area | Fact | Where |
| --- | --- | --- |
| Chat screens | One `<dialog>`; `view` is `chat`, `suggest` or `home`; `suggest` renders `FeedbackForm` directly when `feedbackOn` (from `GET /api/support`). Replies stay unread while the form covers the thread. | `src/components/support-chat-panel.tsx` |
| Intake | `POST /api/feedback` (`feedback.submit`), author identity `sha('uid:'+uid)` or `sha('guest:'+address)`, never stored raw. | `src/app/api/feedback/route.ts`, `src/lib/feedback/service.ts` |
| Backlog | `productBacklog/{id}` with `title`/`summary` `{he,en}` written by the triage model or Claude, `status`, `effort` (absent until Claude sizes it), `demand {total, members, lastAt}`, `risk`. `demand.members` is never incremented today: the intake writes `author.kind` `account` or `guest`, triage counts only `member`. | `src/lib/feedback/triage.ts`, `docs/feedback-intake.md` |
| Policy layer | Every route is `route(operationId, …)` over `operations.ts`: auth, account state, per-account limits (`actionLimits`), per-address limits, in-memory `burstLimits` for cheap public reads, human check, site budgets. | `src/lib/security/*` |
| Switches | `featureEnabled(feature)`; `feedback` is opt-in by Firestore document only (missing or unreadable = off). | `src/lib/security/runtime-switch.ts` |
| Dynamic routes | `route()` passes only the request, so the id is read from the path (pattern of `oauth/grants/[id]`). | `src/app/api/oauth/grants/[id]/route.ts` |

## 3. Design

### 3.1 Data (Firestore, Admin SDK only)

- `productBacklogVotes/{voteId}`: one document per account per item. `voteId = sha256('backlog-vote:' + itemId + ':' + sha256('uid:' + uid))`. Fields: `itemId`, `kind` (`member` when the account has an active trial or paid membership at vote time, else `account`), `at`. **No uid, name, email or address is stored**; the id is a one-way hash.
- `productBacklog/{id}.votes = { total, members, lastAt }`, written in the same transaction as the vote document. `demand` (people who wrote a suggestion) and `updatedAt` are not touched, so votes do not change an item's recency.
- `productBacklog/{id}.hidden` (optional boolean): kept off the ideas screen. Set by Claude for spam or for items made from Or's own requests.
- No new index (one equality query per listed status, filtered and sorted in memory like `triage.ts`), no TTL, no Terraform.
- Vote `kind` comes from the account's `memberships/{uid}` document read inside the vote transaction and classified with the pure `accessFromRecord(...).canUseMarketplace` (no write, no `getMembershipAccess` side effects); a missing document counts as `account`. Unvote decrements by the stored `kind`.

### 3.2 API

| Operation | Route | Auth | Limits | Behaviour |
| --- | --- | --- | --- | --- |
| `feedback.ideas` | `GET /api/feedback/ideas` | `optionalUser`, account `any` | `burstLimits['feedback.ideas']` (in memory, per address) | Gate: `feedback` and `feedbackVotes`. Returns `FeedbackIdeasResponse` (`src/lib/feedback/shared.ts`): at most 30 ideas, Hebrew title and summary only, sorted by votes, then demand, then newest. The shared list is cached 30 s per instance; the viewer's own `supported` flags are read per request (`getAll` of at most 30 vote ids). |
| `feedback.vote` | `PUT /api/feedback/ideas/{id}/vote` | `user`, account `active` | `actionLimits['feedback.vote']` | Body `{ supported: boolean }`. Idempotent set or unset in one transaction (vote document plus counters). 404 when the item is unknown, hidden, unsized or no longer open. Returns `FeedbackVoteResponse`. |

No human check on votes: they need a signed-in, active account and a per-account limit, cost nothing and only reorder items within a size, and members are counted apart [I]. No site-wide budget for the same reason.

### 3.3 Switch

`runtimeSwitches/feedbackVotes`, opt-in like `feedback` (missing document = off), not stopped by the budget guard (no cost). `GET /api/support` returns `feedbackVotes: true` only when `feedback` and `feedbackVotes` are both on.

### 3.4 UI

- New `src/components/feedback-ideas.tsx` (+ CSS module) inside the same dialog: heading, list of cards (title, two-line summary, chip for `approved` or `building`, 👍 toggle with count), "להציע רעיון חדש" button to the existing form, and a back link to the conversation. Optimistic toggle with rollback, per-item pending state, polite live announcements, `aria-pressed`, RTL, mobile sheet, reduced motion.
- Guests: the 👍 shows an inline note with a sign-in link (`/signin`; `safeNextPath` sends most pages back to `/`, so no return path is promised); nothing is sent.
- Whether the viewer is signed in comes from the ideas GET (`signedIn`), because the chat is mounted outside `ViewerProvider`.
- Empty list, switch off, or any error: straight to the form, exactly as today.
- `support-chat-panel.tsx`: `suggest` gets an inner step (`ideas` then `form`); the form's back link returns to the ideas when they were shown ("חזרה לרעיונות"), otherwise to the conversation.

### 3.5 Board and sync (live since 04-12-26)

The board (https://claude.ai/artifact/SeeBjiCkmPpdyMYCybUJXp, version 3) shows a 👍 column and orders by closed last, size, 👍, asking, newest. The sync (every 3 days) copies `votes.total` and `votes.members` only while `feedbackVotes` is on.

### 3.6 Privacy and erasure

- `eraseAccountFeedback(uid)` also deletes the account's vote documents (recomputed from the uid for every backlog item); counters stay, like `demand`.
- Privacy sentence (Or's call, draft in `docs/feedback-intake.md`), added to `/privacy` in the go-live PR.

## 4. Tests and acceptance

- Service: list filters (status, sized, hidden, Hebrew text), order and cap, no private fields (`effort`, `risk`, `demand`, English text) in the response; vote set, repeat, unset, unset when absent; member counting survives a membership change between vote and unvote; 404 for unknown, hidden, unsized and closed items.
- Routes: switch off gives 503 `FEATURE_OFF`; guest PUT gives 401; invalid body 400; registry entries and limits; `GET /api/support` flag.
- Erasure removes vote documents.
- UI: visual check on desktop and a phone width with mocked routes, keyboard and screen-reader labels, RTL.
- `npm test`, `npm run typecheck`, `npm run build` on fresh `main`.

## 5. Status

- [x] Board side: 👍 column and order (04-12-26, artifact version 3); sync prompt updated.
- [x] Build (switch off), 04-12-26: endpoints, ideas screen, tests (1,279 pass), typecheck, build, visual check on desktop and phone, code review fixes (membership dates read as Timestamps via `accessFromStored`, cache generation guard, screen-reader count, focus kept on toggle).
- [x] Build PR #98 merged 04-12-26 (switch off).
- [x] Or approved the privacy sentence (decision card, 04-12-26).
- [x] Go-live PR #99 merged 04-12-26 (`/privacy` sentence, legal date 4 Dec, changelog); `runtimeSwitches/feedbackVotes` `enabled: true`; live check: support flag on, ideas list 200 with public fields only, guest vote 401, screen and sign-in note on phone and desktop. Backlog item marked shipped.
