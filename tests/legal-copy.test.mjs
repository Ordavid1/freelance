import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule, projectRoot } from './helpers/load-ts.mjs';

const identity = loadModule('src/lib/legal/identity.ts');
const read = (path) => readFileSync(`${projectRoot}/${path}`, 'utf8');

test('the date printed on the legal pages is derived from legalUpdated, never typed twice', () => {
  assert.match(identity.legalUpdated, /^\d{4}-\d{2}-\d{2}$/);
  // Node's own Hebrew month names are the reference for all twelve months.
  for (let month = 0; month < 12; month++) {
    const iso = `2026-${String(month + 1).padStart(2, '0')}-17`;
    const reference = new Date(Date.UTC(2026, month, 17)).toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    assert.equal(identity.formatLegalDate(iso), reference, iso);
  }
  assert.equal(identity.legalUpdatedLabel, identity.formatLegalDate(identity.legalUpdated));
  const component = read('src/components/legal-document.tsx');
  assert.match(component, /<time dateTime=\{legalUpdated\}>\{legalUpdatedLabel\}<\/time>/);
  assert.doesNotMatch(component, /\d{1,2} ב(?:ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר) \d{4}/, 'a literal date beside the derived one can drift');
});

test('the Terms call AI-agent projects samples and no longer offer practice proposals on them', () => {
  const terms = read('src/app/terms/page.tsx');
  assert.match(terms, /פרויקטים המסומנים כפרויקטים של סוכן AI הם פרויקטים לדוגמה ואינם הזדמנות עבודה אצל לקוח אנושי\./);
  // Every sample project is closed, so nobody can file a practice proposal on one; the Terms must not promise it.
  assert.doesNotMatch(terms, /הצעת תרגול|אפשר לשמור עליהם/);
});

test('the terms and privacy pages carry the approved external listings clause (Or, 14-12-26) and the legal date moved with it', () => {
  const termsParagraph = 'בחלק ״הזדמנויות מהרשת״ מוצגות מודעות שפורסמו באתרים אחרים ולא ב־Freelance Place. איננו המפרסם ואיננו צד להתקשרות בעקבות מודעה, איננו בודקים אותן מראש ואיננו מתחייבים שהן נכונות, מעודכנות או עדיין פתוחות. הקישור פותח את המודעה באתר המקור; הגשה, שיחה ותשלום מתנהלים שם, מחוץ לפלטפורמה, ועליכם לבדוק את המפרסם לפני שאתם מוסרים פרטים או כסף. מפרסם או בעל זכויות רשאי לבקש הסרה, תיקון או שיוך לחשבון דרך הטופס במודעה או לפי סעיף הדיווחים. נשאף לטפל בבקשת הסרה תוך שני ימי עסקים, ומודעה שהוסרה לא תוצג שוב.';
  const privacySentence = 'בקשת הסרה, תיקון או שיוך של מודעה מאתר אחר, ופרטי הקשר שצורפו אליה (לא חובה), נשמרים 12 חודשים לצורך טיפול בבקשה ותיעודה בלבד. איננו פונים למפרסם בשמכם.';
  const terms = read('src/app/terms/page.tsx');
  const privacy = read('src/app/privacy/page.tsx');
  assert.equal(terms.split(termsParagraph).length - 1, 1);
  const section = terms.slice(terms.indexOf("id: 'external-listings'"));
  assert.ok(section.startsWith("id: 'external-listings', title: 'מודעות מאתרים אחרים'"));
  assert.ok(section.indexOf(termsParagraph) > 0 && section.indexOf(termsParagraph) < section.indexOf("id: '", 10), 'inside its own section');
  assert.ok(terms.indexOf("id: 'integrations'") < terms.indexOf("id: 'external-listings'"), 'after integrations');
  assert.ok(terms.indexOf("id: 'external-listings'") < terms.indexOf("id: 'imports-support'"), 'directly before imports-support');
  assert.equal(privacy.split(privacySentence).length - 1, 1);
  const services = privacy.slice(privacy.indexOf("id: 'new-services'"), privacy.indexOf("id: 'cookies'"));
  assert.ok(services.includes(`<p>${privacySentence}</p>\n    </> },`), 'the last paragraph of new-services');
  assert.equal(identity.legalUpdated, '2026-12-14');
}); 
