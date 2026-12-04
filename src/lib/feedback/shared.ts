// Client-safe constants of the feature suggestion intake (docs/feedback-intake.md). No server-only import.
export const FEEDBACK_MIN_TEXT = 10;
export const FEEDBACK_MAX_TEXT = 2000;
/** Bumped whenever FEEDBACK_CONSENT_TEXT changes; stored with every suggestion as the version the person saw. */
export const FEEDBACK_CONSENT_VERSION = '2026-11-28.1';
export const FEEDBACK_CONSENT_TEXT = 'בשליחה ההצעה נשמרת אצלנו ונקראת על ידי הצוות. היא עשויה להיות מנותחת בכלי בינה מלאכותית ולהיות מסוכמת בלי פרטים מזהים. נא לא לכלול בה פרטים אישיים או רגישים.';
/** Raw suggestion text is kept this long (months); `expiresAt` is stored now, the TTL policy comes with the triage phase. */
export const FEEDBACK_RETENTION_MONTHS = 18;

/** Backlog categories (plan 5.3). The triage model must pick one of these. */
export const BACKLOG_CATEGORIES = ['profile', 'projects', 'proposals', 'messaging', 'billing', 'search', 'notifications', 'integrations', 'other'] as const;
export type BacklogCategory = (typeof BACKLOG_CATEGORIES)[number];
/** Flags the triage model may raise. Any flag keeps a suggestion out of automatic linking. */
export const FEEDBACK_FLAGS = ['abusive', 'contains_personal_data', 'not_a_feature'] as const;
export type FeedbackFlag = (typeof FEEDBACK_FLAGS)[number];
/** Backlog statuses that count as "open" for matching at intake. */
export const OPEN_BACKLOG_STATUSES = ['candidate', 'proposed', 'approved', 'building', 'parked'] as const;
/** A match is linked automatically only at or above this model confidence (and with no flag). */
export const FEEDBACK_MATCH_THRESHOLD = 0.75;
/** At most this many open backlog items are offered to the model. */
export const FEEDBACK_MAX_OFFERED_ITEMS = 50;

// The ideas screen of the support chat (plan 04-12-26-Feature-Suggestions-Community-Votes.md): backlog items listed before the
// suggestion form, each with a thumbs-up that signed-in accounts can toggle. Guests see the list and the counts.
/** Backlog statuses listed on the ideas screen. Only items Claude has sized (`effort.size` set) and that are not `hidden` are shown. */
export const IDEA_STATUSES = ['candidate', 'proposed', 'approved', 'building'] as const;
/** At most this many ideas are listed, most supported first. */
export const FEEDBACK_IDEAS_MAX = 30;
/** One idea as the screen receives it. Title and summary are the backlog's Hebrew text, written by the triage model or Claude, never a visitor's words. */
export type FeedbackIdea = {
  id: string;
  title: string;
  summary: string;
  /** Signed-in accounts that support the idea. */
  votes: number;
  /** Whether the signed-in viewer supports it (always false for guests). */
  supported: boolean;
  /** `approved` and `building` are shown as a chip; every other listed status is `open`. */
  stage: 'open' | 'approved' | 'building';
};
/** Response of GET /api/feedback/ideas. */
export type FeedbackIdeasResponse = { ideas: FeedbackIdea[]; signedIn: boolean };
/** Response of PUT /api/feedback/ideas/{id}/vote (request body `{ supported: boolean }`). */
export type FeedbackVoteResponse = { id: string; supported: boolean; votes: number };
