// Every Hebrew string of the email-and-password sign-in, in one module so the wording can be changed in one place.
// Pure data, no imports: loaded by the client components, the server routes and the mail templates.
// Rule: no message here may say whether an email address is registered, EXCEPT the single Google-merge notice the owner approved
// (`googleMergeNotice`, see register route).

import type { PasswordRuleId } from './password-policy.ts';

export const passwordCopy = {
  rulesHeading: 'אכפת לנו מהמידע שלך ברשת',
  rulesIntro: 'הסיסמה צריכה לכלול:',
  rules: {
    length: 'לפחות 10 תווים',
    lowercase: 'אות קטנה באנגלית',
    uppercase: 'אות גדולה באנגלית',
    digit: 'ספרה',
    symbol: 'סימן מיוחד (למשל ! ? # %)',
  } satisfies Record<PasswordRuleId, string>,
  passwordInvalid: 'הסיסמה לא עומדת בכללים המפורטים.',

  orWithEmail: 'או עם אימייל',
  tabSignIn: 'התחברות עם אימייל',
  tabSignUp: 'יצירת חשבון',
  forgotPassword: 'שכחתי סיסמה',
  continue: 'המשך',
  useSignInPage: 'קיים חשבון עם סיסמה לכתובת הזו. התחברו בעמוד ההתחברות כדי לחבר גם את Google.',
  backToSignIn: 'חזרה להתחברות',
  fields: { firstName: 'שם פרטי', lastName: 'שם משפחה', email: 'אימייל', password: 'סיסמה', newPassword: 'סיסמה חדשה', currentPassword: 'סיסמה נוכחית' },
  submit: { signIn: 'התחברות', signUp: 'יצירת חשבון', sendReset: 'שליחת קישור לאיפוס', savePassword: 'שמירת הסיסמה', busy: 'רגע…' },

  // Sign-in errors never say whether the address exists.
  signInFailed: 'האימייל או הסיסמה שגויים.',
  tooManyAttempts: 'בוצעו יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.',
  genericFailure: 'לא הצלחנו להשלים את הפעולה. נסו שוב.',
  notVerified: 'צריך לאמת את כתובת האימייל לפני ההתחברות. שלחנו קישור אימות לתיבת הדואר שלכם.',
  resendVerification: 'שליחת קישור אימות מחדש',
  verificationResent: 'אם קיים חשבון שממתין לאימות, שלחנו אליו קישור חדש.',

  // Sign-up and reset answers: the same text for every address, except the owner-approved Google-merge notice.
  checkYourEmail: 'בדקו את תיבת הדואר. שלחנו אליכם הודעה עם ההמשך. אם היא לא מגיעה, בדקו גם בספאם.',
  resetRequested: 'אם קיים חשבון עם הכתובת הזו, שלחנו אליו קישור לבחירת סיסמה חדשה.',
  googleMergeNotice: 'מצאנו חשבון Google תחת האימייל שלכם. כדי לאחד, שלחנו לכם קישור להגדרת סיסמה.',
  googleMergeNoticeNext: 'הקישור נשלח לכתובת שהזנתם. אפשר גם לחבר עכשיו ישירות עם Google.',
  connectWithGoogleNow: 'חיבור עכשיו עם Google',
  alreadyGoogleHeading: 'נרשמתם בעבר עם Google?',
  alreadyGoogleBody: 'אפשר לחבר את הסיסמה לחשבון הקיים בחלון Google אחד, במקום ליצור חשבון חדש.',
  googleEmailMismatch: 'חשבון Google שנבחר משתמש בכתובת אימייל אחרת מזו שהוקלדה. בחרו את חשבון Google של הכתובת הזו.',
  accountExistsWithPassword: 'קיים חשבון עם סיסמה לכתובת הזו. הזינו את הסיסמה כדי לחבר גם את Google.',
  googleNeedsFormFirst: 'הזינו אימייל וסיסמה העומדים בכללים, ואז לחצו על החיבור עם Google.',

  // Shown after a password was added to an account that signed in with Google before (link or set via the emailed link).
  mergedNote: 'שימו לב: החשבון שלכם חובר לחשבון Google שנוצר בעבר, והתווספה לחשבונכם סיסמה לצורך התחברות חלופית בעתיד.',

  // /auth/action
  action: {
    title: 'אימות וסיסמה',
    working: 'בודקים את הקישור…',
    invalidLink: 'הקישור אינו תקף או שכבר נעשה בו שימוש. אפשר לבקש קישור חדש מדף ההתחברות.',
    verifiedTitle: 'כתובת האימייל אומתה',
    verifiedBody: 'עכשיו אפשר להתחבר עם האימייל והסיסמה.',
    resetTitle: 'בחירת סיסמה חדשה',
    resetFor: 'הסיסמה תוגדר עבור',
    resetDoneTitle: 'הסיסמה נשמרה',
    resetDoneBody: 'כל ההתחברויות הקודמות לחשבון נותקו. אפשר להתחבר עם הסיסמה החדשה.',
    toSignIn: 'להתחברות',
  },

  // Account settings
  methods: {
    heading: 'דרכי התחברות',
    google: 'חשבון Google',
    password: 'אימייל וסיסמה',
    on: 'מחובר',
    off: 'לא מוגדר',
    addPassword: 'הוספת סיסמה',
    changePassword: 'שינוי סיסמה',
    addPasswordHelp: 'כדי לוודא שזה אתם, תתבקשו להתחבר שוב עם Google, ואז תבחרו סיסמה.',
    added: 'הסיסמה נוספה לחשבון.',
    changed: 'הסיסמה שונתה, וההתחברויות האחרות נותקו.',
    // The password changed but the server could not confirm ending the other sign-ins (even after one retry).
    changedOthersNotEnded: 'הסיסמה שונתה, אך לא הצלחנו לנתק את שאר ההתחברויות. ייתכן שמכשירים אחרים עדיין מחוברים. כדי לנתק אותם, שנו את הסיסמה שוב.',
    reauthFailed: 'האישור מחדש נכשל. בדקו את הסיסמה הנוכחית ונסו שוב.',
  },
  // The header entry opens this panel when the switch is on.
  header: { open: 'התחברות', close: 'סגירה', panelLabel: 'התחברות או יצירת חשבון' },
} as const;

export type PasswordCopy = typeof passwordCopy;
