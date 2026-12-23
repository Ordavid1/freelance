// The post (1080x1350) and story (1080x1920) Satori elements: the feed card on the brand frame. Satori has no
// right-to-left layout, so rows list their left-most item first and Hebrew goes through `visualLine`.
import { EMPLOYMENT_LABELS } from '../projects/employment.ts';
import { projectShareUrl } from '../projects/share-link.ts';
import { applyLabel, sanitizeText, type InstagramProject } from './content.ts';
import { drawable, visualLine, wrapText, type Measure } from './text.ts';

export const IMAGE_SIZES = { post: { width: 1080, height: 1350 }, story: { width: 1080, height: 1920 } } as const;
export type ImageFormat = keyof typeof IMAGE_SIZES;

const INK = '#151719';
const LIME = '#CEEF00';
const CREAM = '#F6F5EF';
const TITLE = '#222540';
const MUTED = '#6b7082';

const LAYOUT = {
  post: { header: 66, cardTop: 176, cardHeight: 970, cardWidth: 820, footer: 1178, circle: 1340, lines: 6 },
  story: { header: 180, cardTop: 370, cardHeight: 1140, cardWidth: 900, footer: 1578, circle: 1910, lines: 8 },
} as const;
const PADDING = 52;

const Logo = () => (
  <svg width="70" height="70" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill={INK} /><g transform="translate(20 20) scale(0.88)" fill={LIME}><path d="M22 0H80V20H22V72H0V22ZM66 30H100V100H22V80H62L80 50H66Z" /><path d="M36 38H56V58H36Z" /></g></svg>
);
const Spark = () => <svg width="28" height="28" viewBox="0 0 24 24" fill={LIME}><path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" /></svg>;
const Heart = () => <svg width="34" height="34" viewBox="0 0 24 24" fill={INK}><path d="M12 21S2 14.500 2 8a5 5 0 0 1 10-1.500A5 5 0 0 1 22 8c0 6.500-10 13-10 13z" /></svg>;
const LinkIcon = () => <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round"><path d="M10 14a4.500 4.500 0 0 0 6.400 0l3-3a4.500 4.500 0 0 0-6.400-6.400l-1 1" /><path d="M14 10a4.500 4.500 0 0 0-6.400 0l-3 3a4.500 4.500 0 0 0 6.400 6.400l1-1" /></svg>;

const pill = { display: 'flex', alignItems: 'center', borderRadius: 999, padding: '2px 18px', fontSize: 24, fontWeight: 700, flexShrink: 0 } as const;
const line = { display: 'flex', whiteSpace: 'nowrap' } as const;

/** One line of free text in visual order, cut with an ellipsis to `width`. */
function fitted(text: string, width: number, size: number, weight: number, measure: Measure) {
  return visualLine(wrapText(drawable(text), width, size, weight, 1, measure)[0] ?? '');
}

export function InstagramCard({ project, format, measure }: { project: InstagramProject; format: ImageFormat; measure: Measure }) {
  const size = IMAGE_SIZES[format];
  const layout = LAYOUT[format];
  const textWidth = layout.cardWidth - PADDING * 2 - 4;
  const title = wrapText(drawable(sanitizeText(project.title, 200)), textWidth, 42, 800, 3, measure);
  // Paragraphs keep their gap; the line budget is shared between them.
  const paragraphs: string[][] = [];
  let left: number = layout.lines;
  const source = project.description.split(/\n\s*\n|\n/).map((part) => drawable(sanitizeText(part, 700))).filter(Boolean);
  for (const [index, paragraph] of source.entries()) {
    if (left <= 0) break;
    const lines = wrapText(paragraph, textWidth, 30, 400, left, measure);
    left -= lines.length;
    if (left <= 0 && index < source.length - 1 && !lines.at(-1)!.endsWith('…')) lines[lines.length - 1] = wrapText(`${lines.at(-1)} ${source[index + 1]}`, textWidth, 30, 400, 1, measure)[0];
    paragraphs.push(lines);
  }
  const url = new URL(projectShareUrl(project.slug));
  const duration = sanitizeText(project.deadline, 100);
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: CREAM, color: INK, fontFamily: 'Heebo' }}>
      <div style={{ display: 'flex', position: 'absolute', left: -260, top: -260, width: 700, height: 700, borderRadius: 350, background: LIME }} />
      <div style={{ display: 'flex', position: 'absolute', left: 820, top: layout.circle - 210, width: 420, height: 420, borderRadius: 210, background: INK }} />

      <div style={{ display: 'flex', position: 'absolute', left: 72, right: 72, top: layout.header, height: 74, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}><Logo /><div style={{ ...line, fontSize: 40, fontWeight: 800, letterSpacing: -1 }}>Freelance Place</div></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: INK, color: LIME, borderRadius: 999, padding: '10px 30px', fontSize: 36, fontWeight: 800 }}><Spark /><div style={line}>{visualLine('פרויקט חדש')}</div></div>
      </div>

      <div style={{ display: 'flex', position: 'absolute', left: (size.width - layout.cardWidth) / 2, top: layout.cardTop, width: layout.cardWidth, height: layout.cardHeight, alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', width: '100%', background: '#ffffff', border: '2px solid #e6e8ef', borderRadius: 44, padding: PADDING - 2, boxShadow: '0 24px 60px rgba(21,23,25,0.10)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 30 }}><Heart /><LinkIcon /></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <div style={{ ...line, fontSize: 22, color: MUTED }}>{visualLine('פרויקט חדש')}</div>
              <div style={{ ...pill, background: '#f1eff6', border: '2px solid #cfc9de', color: '#4a4560' }}>{visualLine(EMPLOYMENT_LABELS[project.employmentType])}</div>
              <div style={{ ...pill, gap: 10, background: '#fbe9e6', border: '2px solid #e3a99f', color: '#a13d2d' }}><div style={{ display: 'flex', width: 16, height: 16, borderRadius: 8, background: '#d12f1b' }} />LIVE</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ ...line, fontSize: 28 }}>{fitted(project.category, textWidth - 520, 28, 400, measure)}</div>
                <div style={{ display: 'flex', width: 18, height: 18, borderRadius: 9, background: LIME }} />
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginTop: 40, color: TITLE, fontSize: 42, fontWeight: 800, lineHeight: 1.45 }}>
            {title.map((text, index) => <div key={index} style={line}>{visualLine(text)}</div>)}
          </div>
          {paragraphs.map((lines, index) => (
            <div key={index} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginTop: 24, color: MUTED, fontSize: 30, fontWeight: 400, lineHeight: 1.7 }}>
              {lines.map((text, row) => <div key={row} style={line}>{visualLine(text)}</div>)}
            </div>
          ))}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 28, marginTop: 56 }}>
            <div style={{ ...line, fontSize: 26, color: MUTED }}>{fitted(duration, textWidth * 0.36, 26, 400, measure)}</div>
            <div style={{ ...line, fontSize: 46, fontWeight: 800 }}>{fitted(sanitizeText(project.budget, 100), textWidth * 0.6, 46, 800, measure)}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 14, marginTop: 30, fontSize: 26, fontWeight: 700 }}>
            <div style={{ display: 'flex', fontSize: 34, fontWeight: 400 }}>+</div>
            <div style={line}>{visualLine(project.employmentType === 'employee' ? 'פרטים והגשת מועמדות' : 'פרטים והגשת הצעה')}</div>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', position: 'absolute', left: 72, top: layout.footer + 8 }}>
        <div style={{ ...line, fontSize: 34, fontWeight: 800 }}>{url.host}</div>
        <div style={{ ...line, fontSize: 21, fontWeight: 700, color: INK }}>{`${url.pathname}${url.search}`}</div>
      </div>
      <div style={{ display: 'flex', position: 'absolute', right: 72, top: layout.footer, height: 98, alignItems: 'center', padding: '0 42px', background: LIME, borderRadius: 24, fontSize: 40, fontWeight: 800 }}>
        <div style={line}>{visualLine(applyLabel(project.employmentType))}</div>
      </div>
    </div>
  );
}
