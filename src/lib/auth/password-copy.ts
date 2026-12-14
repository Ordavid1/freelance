// Every Hebrew string of the email-and-password sign-in, in one module so the wording can be changed in one place.
// Pure data, no imports: loaded by the client components, the server routes and the mail templates.
// Sign-up collects no password: the person chooses it through the emailed link (see note in password-accounts.ts).
// Rule: no message here may say whether an email address is registered, EXCEPT the single Google-merge notice the owner approved
// (`googleMergeNotice`, see register route).

import type { PasswordRuleId } from './password-policy.ts';

export const passwordCopy = {
  rulesHeading: 'אכפת לנו מהמידע שלך ברשת',
  rulesIntro: 'הסיסמה צריכה לכלול:',
  // Shown where a password is CHOSEN: the set-password step of /auth/action (sign-up, merge, reset) and the add/change password forms.
  rules: {
    length: 'לפחות 10 תווים',
    lowercase: 'אות קטנה באנגלית',
    uppercase: 'אות גדולה באנגלית',
    digit: 'ספרה',
    symbol: 'סימן מיוחד (למשל ! ? # %)',
  } satisfies Record<PasswordRuleId, string>,
  passwordInvalid: 'הסיסמה לא עומדת בכללים המפורטים.',
  passwordsDiffer: 'שתי הסיסמאות אינן זהות.',

  orWithEmail: 'או עם אימייל',
  tabsLabel: 'התחברות או הרשמה עם אימייל',
  modeSignIn: 'התחברות',
  modeSignUp: 'הרשמה',
  forgotPassword: 'שכחתי סיסמה',
  continue: 'המשך',
  useSignInPage: 'קיים חשבון עם סיסמה לכתובת הזו. התחברו בעמוד ההתחברות כדי לחבר גם את Google.',
  backToSignIn: 'חזרה להתחברות',
  fields: { firstName: 'שם פרטי', lastName: 'שם משפחה', email: 'אימייל', password: 'סיסמה', newPassword: 'סיסמה חדשה', confirmPassword: 'אימות הסיסמה', currentPassword: 'סיסמה נוכחית' },
  submit: { signIn: 'התחברות', signUp: 'יצירת חשבון', sendReset: 'שליחת קישור לאיפוס', savePassword: 'שמירת הסיסמה', completeSignUp: 'השלמת ההרשמה', busy: 'רגע…' },

  // Sign-in errors never say whether the address exists.
  signInFailed: 'האימייל או הסיסמה שגויים.',
  tooManyAttempts: 'בוצעו יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.',
  genericFailure: 'לא הצלחנו להשלים את הפעולה. נסו שוב.',
  // An account that has a password but whose address was never verified (it can only predate the choose-a-password sign-up): no session.
  notVerified: 'ההרשמה לחשבון הזה לא הושלמה. בקשו קישור לבחירת סיסמה דרך "שכחתי סיסמה", ואחרי השמירה אפשר להתחבר.',

  // Sign-up and reset answers: the same text for every address, except the owner-approved Google-merge notice.
  checkYourEmail: 'בדקו את תיבת הדואר. שלחנו אליכם הודעה עם קישור להמשך, שם תבחרו סיסמה. אם היא לא מגיעה, בדקו גם בספאם, או שלחו את הטופס שוב.',
  resetRequested: 'אם קיים חשבון עם הכתובת הזו, שלחנו אליו קישור לבחירת סיסמה חדשה.',
  googleMergeNotice: 'מצאנו חשבון Google תחת האימייל שלכם. כדי לאחד, שלחנו לכם קישור להגדרת סיסמה.',
  accountExistsWithPassword: 'קיים חשבון עם סיסמה לכתובת הזו. הזינו את הסיסמה כדי לחבר גם את Google.',

  // Shown after a password was added to an account that signed in with Google before (link or set via the emailed link).
  mergedNote: 'שימו לב: החשבון שלכם חובר לחשבון Google שנוצר בעבר, והתווספה לחשבונכם סיסמה לצורך התחברות חלופית בעתיד.',

  // /auth/action
  action: {
    title: 'אימות וסיסמה',
    working: 'בודקים את הקישור…',
    invalidLink: 'הקישור אינו תקף או שכבר נעשה בו שימוש. אפשר לבקש קישור חדש מדף ההתחברות.',
    signupTitle: 'ברוכים הבאים ל־Freelance Place',
    signupIntro: 'עוד צעד אחד: בחרו סיסמה לחשבון. הלחיצה על הקישור שקיבלתם במייל אישרה שהכתובת הזו שלכם.',
    signupFor: 'החשבון ייווצר עבור',
    signupSigningIn: 'הסיסמה נשמרה. מתחברים…',
    signupSignInFailed: 'הסיסמה נשמרה וכתובת האימייל אומתה, אבל לא הצלחנו להתחבר אוטומטית. אפשר להתחבר עכשיו עם האימייל והסיסמה.',
    resetTitle: 'בחירת סיסמה חדשה',
    resetFor: 'הסיסמה תוגדר עבור',
    resetDoneTitle: 'הסיסמה נשמרה',
    resetDoneBody: 'כל ההתחברויות הקודמות לחשבון נותקו. אפשר להתחבר עם הסיסמה החדשה.',
    toSignIn: 'להתחברות',
    // Answers of the reset route once the code is spent (the password is saved in every one of them).
    savedSignIn: 'הסיסמה נשמרה. אפשר להתחבר איתה.',
    savedSessionsNotEnded: 'הסיסמה נשמרה. אפשר להתחבר איתה, אך לא הצלחנו לנתק את שאר ההתחברויות לחשבון. כדי לנתק אותן, שנו את הסיסמה שוב.',
    savedVerifyPending: 'הסיסמה נשמרה, אך לא הצלחנו לרשום את אימות הכתובת. בקשו קישור חדש דרך "שכחתי סיסמה" כדי להשלים.',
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
  // The header entry opens the sign-in dialog when the switch is on.
  header: { open: 'התחברות', close: 'סגירה', panelLabel: 'התחברות או יצירת חשבון' },
} as const;

export type PasswordCopy = typeof passwordCopy;
