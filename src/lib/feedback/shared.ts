// Client-safe constants of the feature suggestion intake (docs/feedback-intake.md). No server-only import.
export const FEEDBACK_MIN_TEXT = 10;
export const FEEDBACK_MAX_TEXT = 2000;
/** Bumped whenever FEEDBACK_CONSENT_TEXT changes; stored with every suggestion as the version the person saw. */
export const FEEDBACK_CONSENT_VERSION = '2026-11-28.1';
export const FEEDBACK_CONSENT_TEXT = 'בשליחה ההצעה נשמרת אצלנו ונקראת על ידי הצוות. היא עשויה להיות מנותחת בכלי בינה מלאכותית ולהיות מסוכמת בלי פרטים מזהים. נא לא לכלול בה פרטים אישיים או רגישים.';
/** Raw suggestion text is kept this long (months); `expiresAt` is stored now, the TTL policy comes with the triage phase. */
export const FEEDBACK_RETENTION_MONTHS = 18;
