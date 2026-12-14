// The three emails of password sign-in, as pure renderers (no I/O, no server-only imports) so they are unit-testable.
// Hebrew, right-to-left with inline `direction:rtl` on every block (mail clients drop <style> and the dir attribute inconsistently).
// The link is always OUR action page (action-links.ts), never Firebase's hosted handler. Sending is in auth-mail-send.ts.

export type AuthMailKind = 'signUp' | 'resetPassword' | 'googleMerge';
export type AuthMail = { subject: string; text: string; html: string };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

type Copy = { subject: string; heading: string; paragraphs: string[]; button: string; footer: string };

const COPY: Record<AuthMailKind, Copy> = {
  signUp: {
    subject: 'השלמת ההרשמה ל־Freelance Place: בחירת סיסמה',
    heading: 'עוד צעד אחד ואתם בפנים',
    paragraphs: ['כדי להשלים את ההרשמה, בחרו סיסמה. הלחיצה על הכפתור מאשרת גם שהכתובת הזו שלכם.', 'הקישור תקף לזמן קצר ולשימוש חד־פעמי.'],
    button: 'בחירת סיסמה והשלמת ההרשמה',
    footer: 'לא נרשמתם ל־Freelance Place? אפשר להתעלם מההודעה, ושום דבר לא ישתנה. בלי הלחיצה על הקישור לא נוצרת סיסמה והחשבון לא נפתח.',
  },
  resetPassword: {
    subject: 'איפוס הסיסמה ב־Freelance Place',
    heading: 'בחירת סיסמה חדשה',
    paragraphs: ['קיבלנו בקשה לאפס את הסיסמה לחשבון שלכם. הקישור תקף לזמן קצר ולשימוש חד־פעמי.', 'אחרי השמירה כל ההתחברויות הקודמות לחשבון ינותקו.'],
    button: 'בחירת סיסמה חדשה',
    footer: 'לא ביקשתם? אפשר להתעלם מההודעה. הסיסמה הקיימת לא תשתנה.',
  },
  googleMerge: {
    subject: 'חיבור סיסמה לחשבון Freelance Place שלכם',
    heading: 'מצאנו חשבון Google תחת האימייל שלכם',
    paragraphs: [
      'ביקשתם ליצור חשבון עם אימייל וסיסמה, אבל כבר קיים חשבון Freelance Place שמחובר עם Google לכתובת הזו.',
      'אצלנו לכל אדם יש חשבון אחד, אז במקום ליצור חשבון נוסף נוסיף סיסמה לחשבון הקיים. הפרויקטים, ההצעות והשיחות שלכם נשארים במקומם, והכניסה עם Google ממשיכה לעבוד.',
      'לחצו על הכפתור, בחרו סיסמה, ובזה זה נגמר. הקישור תקף לזמן קצר ולשימוש חד־פעמי.',
    ],
    button: 'הגדרת סיסמה לחשבון הקיים',
    footer: 'לא ביקשתם? אפשר להתעלם מההודעה. בלי הלחיצה על הקישור שום דבר לא ישתנה בחשבון.',
  },
};

export function buildAuthMail(kind: AuthMailKind, link: string, name?: string): AuthMail {
  const copy = COPY[kind];
  const greeting = name?.trim() ? `שלום ${name.trim()},` : 'שלום,';
  const block = 'direction:rtl;text-align:right;font-family:Arial,Helvetica,sans-serif;color:#17263a;';
  const html = `<div dir="rtl" lang="he" style="${block}max-width:560px;margin:0 auto;padding:24px;line-height:1.7">`
    + `<h2 style="${block}margin:0 0 16px">${escapeHtml(copy.heading)}</h2>`
    + `<p style="${block}margin:0 0 12px">${escapeHtml(greeting)}</p>`
    + copy.paragraphs.map((paragraph) => `<p style="${block}margin:0 0 12px">${escapeHtml(paragraph)}</p>`).join('')
    + `<p style="${block}margin:24px 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#145a4e;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700">${escapeHtml(copy.button)}</a></p>`
    + `<p style="${block}margin:0 0 12px;font-size:13px;color:#4a5a6e">אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:<br><span dir="ltr" style="direction:ltr;text-align:left;display:block;word-break:break-all">${escapeHtml(link)}</span></p>`
    + `<hr style="border:none;border-top:1px solid #dfe5ea;margin:20px 0">`
    + `<p style="${block}margin:0;font-size:13px;color:#4a5a6e">${escapeHtml(copy.footer)}</p></div>`;
  const text = [greeting, '', ...copy.paragraphs.flatMap((paragraph) => [paragraph, '']), `${copy.button}: ${link}`, '', copy.footer].join('\n');
  return { subject: copy.subject, text, html };
}
