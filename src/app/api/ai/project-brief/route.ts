import { NextResponse } from 'next/server';
import { generateWithVertex, isVertexConfigured } from '@/lib/ai';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

const CATEGORIES = ['כללי', 'מיתוג ותוכן', 'עיצוב מוצר', 'פיתוח אתרים', 'וידאו ואנימציה', 'ייעוץ עסקי'];
const BRIEF_SCHEMA = { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' }, skills: { type: 'array', items: { type: 'string' } }, category: { type: 'string', enum: CATEGORIES }, budget: { type: 'string' }, deadline: { type: 'string' } }, required: ['title', 'description', 'skills', 'category', 'budget', 'deadline'] };

export const POST = route('ai.projectBrief', { body: { type: 'json', maxBytes: 12_000 } }, async ({ body: input }) => {
  const body = input as { sentence?: unknown } | null;
  if (typeof body?.sentence !== 'string' || body.sentence.trim().length < 8 || body.sentence.length > 3000) return NextResponse.json({ error: 'כתבו לפחות משפט קצר (עד 3,000 תווים).' }, { status: 400 });
  if (!isVertexConfigured()) {
    if (process.env.NODE_ENV === 'production') return NextResponse.json({ error: 'Vertex AI לא הוגדר בסביבה הזו.' }, { status: 503 });
    return NextResponse.json({ demo: true, title: 'טיוטת הדגמה', description: `${body.sentence.trim()}\n\nנרצה לעבוד יחד על הגדרת התכולה והתוצרים.`, skills: ['כישורים לדוגמה'], category: 'כללי', budget: '₪3,000–5,000', deadline: '2–3 שבועות' });
  }
  try {
    const prompt = `את/ה עוזר/ת לבעל/ת עסק לנסח פרסום פרויקט לפרילנסרים בישראל. קח/י את התיאור הקצר והפוך/י אותו לבריף עשיר ושימושי בעברית, שפרילנסר יוכל להגיש עליו הצעה בלי לשאול שאלות בסיסיות.

כללים:
- עובדות שהמשתמש/ת מסר/ה נשמרות כפי שהן. מה שלא נמסר מנוסח כהנחה סבירה או כשאלה פתוחה, לא כעובדה.
- התיאור בנוי מפסקת פתיחה (מה העסק צריך ולמה), ואחריה סעיפים עם כותרת בשורה משלה: תכולת הפרויקט, תוצרים, דרישות וכלים מומלצים, מה הלקוח/ה יספק/ו, שאלות פתוחות להבהרה. כל סעיף ברשימה עם מקף, 3 עד 6 שורות, ענייני ומעשי.
- כישורים: 4 עד 8 כישורים מקצועיים ספציפיים.
- תחום: אחד מהרשימה בלבד: ${CATEGORIES.join(', ')}.
- תקציב: הצעת טווח בשקלים לשוק הפרילנס בישראל לפי היקף העבודה, בפורמט "₪4,000–6,000". אם נמסר תקציב, השתמש/י בו.
- לוח זמנים: הערכה ריאלית בפורמט כמו "3–4 שבועות". אם נמסר מועד, השתמש/י בו.
- החזר/י JSON בלבד.

קלט: ${body.sentence}`;
    const result = await generateWithVertex(prompt, { responseJsonSchema: BRIEF_SCHEMA }) as { title?: unknown; description?: unknown; skills?: unknown; category?: unknown; budget?: unknown; deadline?: unknown };
    if (typeof result?.title !== 'string' || !result.title.trim() || typeof result?.description !== 'string' || !Array.isArray(result?.skills) || !result.skills.every((x) => typeof x === 'string')) throw new Error('Invalid draft shape');
    const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
    const category = typeof result.category === 'string' && CATEGORIES.includes(result.category) ? result.category : 'כללי';
    return NextResponse.json({ demo: false, title: result.title.slice(0, 120), description: result.description.slice(0, 5000), skills: result.skills.slice(0, 12), category, budget: text(result.budget, 60), deadline: text(result.deadline, 60) });
  } catch { return NextResponse.json({ error: 'לא הצלחנו ליצור טיוטה ב־Vertex AI. בדקו הרשאות וחיבור ל־GCP ונסו שוב.' }, { status: 502 }); }
});
