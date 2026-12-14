# User changelog ("מה חדש")

## Where entries live

`src/lib/changelog/entries.ts` is the only source. `CHANGELOG_ENTRIES` is ordered newest first. The "מה חדש" button (`src/components/changelog.tsx`) sits beside the privacy and terms links in the workspace side panel, and in a row at the end of the workspace feed on phones and short desktop windows, where that footer is hidden. While `/ai` is served, a link to it (`src/components/mcp-entry-link.tsx`) sits beside the button in both places. One `ChangelogProvider` in `src/app/layout.tsx` owns the single dialog; the panel (`changelog-panel.tsx`) loads on first open. Hebrew only for now: the optional `en` fields are data for a later language switch and are not rendered.

## Adding an entry

Add it in the same pull request as the feature, at the top of the array, so the changelog never announces something that is not deployed.

- `id`: unique kebab-case slug. `date`: the release date (YYYY-MM-DD). `kind`: `new`, `improved` or `fixed`.
- `title.he` up to 80 characters, `body.he` up to 400. Plain text, no HTML or URLs.
- `link`: optional internal path starting with `/`. `fromSuggestions: true` shows the "ביקשתם, בנינו" mark (a flag only, never a name).
- A link to a page behind a runtime switch (`requiresFeature` in the page registry, such as `/ai`) is hidden while that page is not served; the entry stays. `unservedChangelogLinks()` (`src/lib/changelog/served.ts`, via `linkServed` in `src/lib/seo/served.ts`) computes it in the root layout. Paths the registry does not know are never hidden.
- `requiresFeature`: optional runtime switch name. While that switch is off the whole entry is hidden (panel, unseen dot, toast); `hiddenChangelogEntryIds()` (same `served.ts`) computes it in the root layout. Use it for an entry that ships in the same pull request as a feature that goes live later.
- Run `npm run test:changelog`.

## Copy rules

Friendly Hebrew for freelancers and clients, describing what the person can now do. Only user-visible, live changes. Never mention internal work (security, SEO, ads, infrastructure, tests), seed or AI showcase projects, prices, trial length or other numbers that change, names of people, or anything behind a flag that is off.

## Seen state

`localStorage` key `fz-changelog-seen` holds the id of the newest entry the viewer opened. A dot appears on the button while it differs from `latestEntryId()`. Storage is read after mount and every access is in try/catch; without storage the page works and the dot clears for the session once the panel is opened.

## Feature toast

A small non-modal popup (`src/components/feature-toast.tsx`) that announces a new feature site-wide. It is data-driven: an entry opts in with a `toast` field, the component has no feature-specific code.

- Placement: toasts render inside the shared bottom-left `ToastStack` (`src/components/toast-stack.tsx`, mounted in `src/app/layout.tsx` inside `ChangelogProvider`), one closable card each. New announcements should render with `<Toast>` and add themselves to the stack in `layout.tsx`.
- When to add one: only for a change people should try now. At most one active toast at a time is recommended (the newest eligible entry wins). Keep `until` within 45 days of the entry date.
- Fields: `toast.title.he` (up to 60 characters), `toast.body.he` (up to 220, one or two sentences saying what to do now), `toast.cta.he` (button label, up to 28) and `toast.until` (last ISO date it may show, inclusive). The button goes to the entry's `link`, which is required. Plain Hebrew text, same copy rules as entries.
- It shows after about 1.2 s when today (viewer's local date) is between the entry date and `until`, the link is served, and the viewer has not dismissed it. It hides while the changelog panel is open. Closing, the button, and "עוד ב׳מה חדש׳" all dismiss it for good; Escape dismisses it when focus is inside.
- Dismissal: `localStorage` key `fz-feature-toast-dismissed`, a JSON array of entry ids (newest 20 kept), read defensively and always in try/catch. Without storage it still shows and closes for the session.
- Analytics (`trackEvent`, each with `{ entry_id }`): `feature_toast_shown`, `feature_toast_clicked`, `feature_toast_more`, `feature_toast_dismissed`.
