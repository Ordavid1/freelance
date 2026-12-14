// APPROVED by Or on 14-12-26: the section name and the card wording are kept as shown.
//
// Every visible Hebrew string of the external opportunities section, its card and its report dialog lives here and nowhere
// else, so the wording can be reviewed in one place. Sentences from plan sections 5 and 6.8 are used verbatim as the drafts.
// The terms and privacy sentences (WP7) live in src/app/terms/page.tsx and src/app/privacy/page.tsx (approved 14-12-26).
import type { ExternalMarket, ExternalPay, ExternalWorkMode } from '@/lib/external/types';

export const SECTION_COPY = {
  heading: 'הזדמנויות מהרשת',
  intro: 'מודעות מאתרים אחרים. הן לא פרויקטים של Freelance Place, ההגשה נעשית באתר המקור.',
  filtersLabel: 'סינון מודעות מהרשת',
  rowLabels: { workMode: 'אופן עבודה', category: 'תחום', market: 'מיקום' },
  allFilter: 'הכול',
  showMore: 'הצג עוד',
  sourcesFooter: 'מקורות:',
  sourceLinkLabel: (name: string) => `${name} (נפתח בכרטיסייה חדשה)`,
} as const;

export const MARKET_LABEL: Record<Exclude<ExternalMarket, 'unclear'>, string> = { israel: 'בישראל', abroad: 'מחוץ לישראל' };
/** Nothing is shown for `unknown`. */
export const WORK_MODE_LABEL: Record<Exclude<ExternalWorkMode, 'unknown'>, string> = { remote: 'מרחוק', hybrid: 'היברידי', onsite: 'במשרד' };

export const CARD_COPY = {
  sourcePill: (sourceName: string) => `מקור חיצוני · ${sourceName}`,
  open: 'לפרטים באתר המקור',
  openAriaLabel: (sourceName: string) => `לפרטים באתר המקור, ${sourceName} (נפתח בכרטיסייה חדשה)`,
  disclosure: 'המודעה לא פורסמה ב־Freelance Place ואין לנו קשר למפרסם. הגשה, שיחה ותשלום מתנהלים מחוץ לפלטפורמה.',
  report: 'המודעה שלך? בקשת הסרה או שיוך לחשבון',
  summaryLabel: 'תקציר אוטומטי',
  postedLabel: (relative: string) => `פורסם ${relative}`,
  collectedLabel: (date: string) => `נאסף ${date}`,
  organisationLabel: 'מפרסם',
  locationLabel: 'מיקום',
  payLabel: 'שכר כפי שפורסם',
} as const;

export const PAY_COPY = {
  currencySymbol: '₪',
  period: { month: 'לחודש' } as Record<ExternalPay['period'], string>,
  range: (min: string, max: string) => `${min}–${max}`,
  from: (min: string) => `מ־${min}`,
  upTo: (max: string) => `עד ${max}`,
} as const;

export const DIALOG_COPY = {
  title: 'בקשת הסרה, שיוך או תיקון',
  closeLabel: 'סגירה',
  kindLabel: 'מה ברצונך לבקש?',
  kinds: { removal: 'הסרת המודעה', claim: 'שיוך לחשבון', correction: 'תיקון פרט במודעה' },
  messageLabel: 'פרטים',
  messageHelp: 'כתבו בקצרה מה הבקשה. 10 עד 1,000 תווים.',
  counter: (used: number, max: number) => `${used} מתוך ${max}`,
  contactLabel: 'דרך ליצור קשר (לא חובה)',
  contactHelp: 'מספיק מייל או טלפון. נשתמש בזה רק כדי לחזור אליך בנוגע לבקשה.',
  retention: 'ההודעה ופרטי הקשר נשמרים אצלנו רק לטיפול בבקשה. אנחנו לא שולחים בשבילך דוא״ל ולא פונים למפרסם.',
  send: 'שליחת הבקשה',
  sending: 'שולחים…',
  confirmation: 'הבקשה התקבלה. תודה, נבדוק אותה.',
  errors: {
    messageShort: 'ההודעה קצרה מדי. יש לכתוב לפחות 10 תווים.',
    messageLong: 'ההודעה ארוכה מדי. אפשר עד 1,000 תווים.',
    contactLong: 'פרטי הקשר ארוכים מדי. אפשר עד 200 תווים.',
    network: 'לא הצלחנו לשלוח את הבקשה. בדקו את החיבור ונסו שוב.',
    rateLimited: 'נשלחו יותר מדי בקשות. אפשר לנסות שוב מאוחר יותר.',
    humanCheck: 'לא הצלחנו לאמת שהבקשה נשלחה על ידי אדם. נסו שוב בעוד רגע.',
    invalid: 'הבקשה אינה תקינה. בדקו את הפרטים ונסו שוב.',
    unavailable: 'לא הצלחנו לקבל את הבקשה כרגע. אפשר לנסות שוב.',
  },
} as const;

/** Stable `data-analytics-id` values (docs/analytics.md). Never include a title, slug or any listing text. */
export const ANALYTICS_IDS = {
  open: (sourceId: string) => `external-open-${sourceId}`,
  reportOpen: (sourceId: string) => `external-report-open-${sourceId}`,
  reportSend: 'external-report-send',
  showMore: 'external-show-more',
} as const;
