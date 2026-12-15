'use client';
// One external listing as a card. Honesty rules (plan section 5): always labelled as external, always a link out, never a
// platform project (no LIVE pill, counters, bid or save controls, logo), the source and collection date visible.
import type { ExternalPay, ExternalProject } from '@/lib/external/types';
import { ANALYTICS_IDS, CARD_COPY, MARKET_LABEL, PAY_COPY, WORK_MODE_LABEL } from './external-opportunities-copy';
import styles from './external-project-card.module.css';

export type ExternalCardProps = { item: ExternalProject; now: number; onReport: (item: ExternalProject, trigger: HTMLElement) => void };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The card only ever links out over https; anything else (javascript:, http:, garbage) is refused. */
export function isSafeHttpsUrl(value: string): boolean {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/** Hebrew relative time. A date in the future (clock skew) reads as "just now". */
export function formatRelative(from: number, now: number): string {
  const diff = now - from;
  if (!(diff >= MINUTE)) return 'הרגע';
  if (diff < HOUR) { const n = Math.floor(diff / MINUTE); return n === 1 ? 'לפני דקה' : `לפני ${n} דקות`; }
  if (diff < DAY) { const n = Math.floor(diff / HOUR); return n === 1 ? 'לפני שעה' : n === 2 ? 'לפני שעתיים' : `לפני ${n} שעות`; }
  const days = Math.floor(diff / DAY);
  if (days === 1) return 'אתמול';
  if (days < 7) return days === 2 ? 'לפני יומיים' : `לפני ${days} ימים`;
  if (days < 30) { const n = Math.floor(days / 7); return n === 1 ? 'לפני שבוע' : n === 2 ? 'לפני שבועיים' : `לפני ${n} שבועות`; }
  if (days < 365) { const n = Math.floor(days / 30); return n === 1 ? 'לפני חודש' : n === 2 ? 'לפני חודשיים' : `לפני ${n} חודשים`; }
  const years = Math.floor(days / 365);
  return years === 1 ? 'לפני שנה' : years === 2 ? 'לפני שנתיים' : `לפני ${years} שנים`;
}

/** Pay exactly as published: min only, max only, a range or one figure; never converted. Empty when no figure is present. */
export function formatPay(pay: ExternalPay): string {
  const number = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 });
  const hasMin = typeof pay.min === 'number' && Number.isFinite(pay.min);
  const hasMax = typeof pay.max === 'number' && Number.isFinite(pay.max);
  let amount: string;
  if (hasMin && hasMax) amount = pay.min === pay.max ? number.format(pay.min as number) : PAY_COPY.range(number.format(pay.min as number), number.format(pay.max as number));
  else if (hasMin) amount = PAY_COPY.from(number.format(pay.min as number));
  else if (hasMax) amount = PAY_COPY.upTo(number.format(pay.max as number));
  else return '';
  return `${amount} ${PAY_COPY.currencySymbol} ${PAY_COPY.period[pay.period]}`;
}

// A fixed zone so the collection date reads the same on the server and in the browser.
const collectedDate = (ms: number) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(ms));

/** The listing's site as people know it (`drushimavodot.co.il`), from the card's own link; empty when it cannot be read. */
export function displayHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function ExternalProjectCard({ item, now, onReport }: ExternalCardProps) {
  if (!isSafeHttpsUrl(item.sourceUrl)) return null;
  const pay = item.pay ? formatPay(item.pay) : '';
  const sourceHost = displayHost(item.sourceUrl);
  const workMode = item.workMode === 'unknown' ? null : WORK_MODE_LABEL[item.workMode];
  return (
    <article className={styles.card}>
      <div className={styles.tags}>
        <span className={`${styles.pill} ${styles.source}`}>{CARD_COPY.sourcePill}</span>
        <span className={styles.pill}>{MARKET_LABEL[item.market]}</span>
        {workMode && <span className={styles.pill}>{workMode}</span>}
      </div>
      <h3 className={styles.title} dir="auto"><bdi>{item.title}</bdi></h3>
      <dl className={styles.facts}>
        {item.organisation && <div><dt>{CARD_COPY.organisationLabel}</dt><dd dir="auto"><bdi>{item.organisation}</bdi></dd></div>}
        {item.location && <div><dt>{CARD_COPY.locationLabel}</dt><dd dir="auto"><bdi>{item.location}</bdi></dd></div>}
        {pay && <div><dt>{CARD_COPY.payLabel}</dt><dd>{pay}</dd></div>}
      </dl>
      {item.excerpt && <p className={styles.excerpt} dir="auto">{item.excerpt}</p>}
      {item.summaryHe && (
        <div className={styles.summary}>
          <span className={styles.summaryLabel}>{CARD_COPY.summaryLabel}</span>
          <p>{item.summaryHe}</p>
        </div>
      )}
      <p className={styles.dates}>
        <span>{CARD_COPY.postedLabel(formatRelative(item.postedAt, now))}</span>
        <span>{CARD_COPY.collectedLabel(collectedDate(item.fetchedAt))}</span>
      </p>
      <a
        className={styles.open}
        href={item.sourceUrl}
        target="_blank"
        rel="noopener noreferrer nofollow"
        aria-label={CARD_COPY.openAriaLabel(item.sourceName)}
        data-analytics-id={ANALYTICS_IDS.open(item.sourceId)}
      >{CARD_COPY.open}</a>
      {sourceHost && <p className={styles.sourceHost} dir="ltr">{sourceHost}</p>}
      <p className={styles.disclosure}>{CARD_COPY.disclosure}</p>
      <button type="button" className={styles.report} data-analytics-id={ANALYTICS_IDS.reportOpen(item.sourceId)} onClick={(event) => onReport(item, event.currentTarget)}>{CARD_COPY.report}</button>
    </article>
  );
}
