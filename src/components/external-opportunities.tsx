'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ExternalProject } from '@/lib/external/types';
import { ANALYTICS_IDS, MARKET_LABEL, SECTION_COPY, WORK_MODE_LABEL } from './external-opportunities-copy';
import { ExternalProjectCard } from './external-project-card';
import { ExternalReportDialog } from './external-report-dialog';
import { FIRST_PAGE, applyFilters, buildChips, categoryLabel, hasMore, loadSection, nextShown } from '@/lib/external/section-model';
import type { SectionData, SectionFilters } from '@/lib/external/section-model';
import styles from './external-opportunities.module.css';

const NO_FILTERS: SectionFilters = { workMode: null, category: null, market: null };

type ChipRowProps = { groupLabel: string; options: string[]; selected: string | null; label: (value: string) => string; onSelect: (value: string | null) => void };

/** One row of toggle chips: "all" is pressed while nothing is selected; pressing the selected chip clears it. */
function ChipRow({ groupLabel, options, selected, label, onSelect }: ChipRowProps) {
  if (options.length === 0) return null;
  return (
    <div className={styles.chipRow} role="group" aria-label={groupLabel}>
      <button type="button" className={styles.chip} aria-pressed={selected === null} onClick={() => onSelect(null)}>{SECTION_COPY.allFilter}</button>
      {options.map((value) => (
        <button key={value} type="button" className={styles.chip} aria-pressed={selected === value} onClick={() => onSelect(selected === value ? null : value)}>{label(value)}</button>
      ))}
    </div>
  );
}

/** Listings from other sites. Renders nothing until a non-empty list has loaded, and nothing after any failure. */
export default function ExternalOpportunities({ initialData }: { initialData?: SectionData }) {
  const [data, setData] = useState<SectionData | null>(initialData ?? null);
  const [filters, setFilters] = useState<SectionFilters>(NO_FILTERS);
  const [shown, setShown] = useState(FIRST_PAGE);
  const [report, setReport] = useState<ExternalProject | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [now] = useState(() => Date.now());
  const headingId = useId();

  useEffect(() => {
    if (initialData) return;
    const controller = new AbortController();
    // A plain timer instead of AbortSignal.any, which older browsers lack; a timeout aborts and the section stays empty.
    const timer = setTimeout(() => controller.abort(), 15_000);
    void loadSection(fetch, controller.signal).then((loaded) => {
      clearTimeout(timer);
      if (!controller.signal.aborted) setData(loaded);
    });
    return () => { clearTimeout(timer); controller.abort(); };
  }, [initialData]);

  const openReport = useCallback((item: ExternalProject, from: HTMLElement) => { trigger.current = from; setReport(item); }, []);
  const closeReport = useCallback(() => {
    setReport(null);
    const from = trigger.current;
    trigger.current = null;
    // Wait for the dialog to unmount; if the card is gone, the heading is the nearest stable place.
    queueMicrotask(() => { if (from?.isConnected) from.focus(); else heading.current?.focus(); });
  }, []);

  if (!data || data.items.length === 0) return null;

  const chips = buildChips(data.items);
  const filtered = applyFilters(data.items, filters);
  const visible = filtered.slice(0, shown);
  const change = (key: keyof SectionFilters) => (value: string | null) => { setFilters((current) => ({ ...current, [key]: value })); setShown(FIRST_PAGE); };

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1} className={styles.heading}>{SECTION_COPY.heading}</h2>
      <p className={styles.intro}>{SECTION_COPY.intro}</p>
      <div className={styles.filters} role="group" aria-label={SECTION_COPY.filtersLabel}>
        <ChipRow groupLabel={SECTION_COPY.rowLabels.workMode} options={chips.workModes} selected={filters.workMode} label={(value) => WORK_MODE_LABEL[value as keyof typeof WORK_MODE_LABEL] ?? value} onSelect={change('workMode')} />
        <ChipRow groupLabel={SECTION_COPY.rowLabels.category} options={chips.categories} selected={filters.category} label={categoryLabel} onSelect={change('category')} />
        {chips.showMarket ? <ChipRow groupLabel={SECTION_COPY.rowLabels.market} options={chips.markets} selected={filters.market} label={(value) => MARKET_LABEL[value as keyof typeof MARKET_LABEL] ?? value} onSelect={change('market')} /> : null}
      </div>
      <ul className={styles.list}>
        {visible.map((item) => (
          <li key={item.slug} className={styles.item}><ExternalProjectCard item={item} now={now} onReport={openReport} /></li>
        ))}
      </ul>
      {hasMore(visible.length, filtered.length) ? (
        <button type="button" className={`${styles.more}`} data-analytics-id={ANALYTICS_IDS.showMore} onClick={() => setShown((current) => nextShown(current, filtered.length))}>{SECTION_COPY.showMore}</button>
      ) : null}
      {data.sources.length > 0 ? (
        <p className={styles.sources}>
          {SECTION_COPY.sourcesFooter}{' '}
          {data.sources.map((source, index) => (
            <span key={source.id}>
              {index > 0 ? ', ' : ''}
              <a href={source.url} target="_blank" rel="noopener noreferrer nofollow">{SECTION_COPY.sourceLinkLabel(source.name)}</a>
            </span>
          ))}
        </p>
      ) : null}
      {report ? <ExternalReportDialog item={report} onClose={closeReport} /> : null}
    </section>
  );
}
