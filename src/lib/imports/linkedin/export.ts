// LinkedIn data export ("Settings → Data privacy → Get a copy of your data") to labelled profile source text.
// The member downloads the archive from LinkedIn and uploads it (or single CSVs from it). Only allow-listed files
// and columns are read: private fields that the archive also holds (address, birth date, phone, e-mail, messages,
// connections, recommendations written by other people, ads data) are never parsed. Pure and isomorphic.
import { fitSections, SOURCE_TEXT_MAX, type SourceSection } from '@/lib/imports/source-text';

const CSV_MAX_CHARS = 2_000_000;
const MAX_ROWS = 300;
const CELL_MAX = 1_500;

/** RFC 4180 CSV (quoted fields, doubled quotes, CRLF), bounded in characters and rows. */
export function parseCsv(text: string, maxRows = MAX_ROWS + 10): string[][] {
  const input = text.replace(/^﻿/, '').slice(0, CSV_MAX_CHARS);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"') { if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += char;
      continue;
    }
    if (char === '"' && cell === '') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      if (rows.length >= maxRows) return rows;
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

const clean = (value: string | undefined, max = CELL_MAX) => (value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' / ').trim().slice(0, max);
const normalize = (header: string) => header.trim().toLowerCase().replace(/[^a-z]+/g, ' ').trim();

type Kind = 'profile' | 'positions' | 'education' | 'skills' | 'certifications' | 'languages' | 'projects' | 'honors' | 'courses' | 'publications' | 'volunteering';

/** Each kind is recognised by required headers, so a renamed file still parses; only `columns` are ever read. */
const KINDS: Record<Kind, { file: string; required: string[]; columns: string[]; exact?: boolean }> = {
  profile: { file: 'profile.csv', required: ['first name', 'headline'], columns: ['first name', 'last name', 'headline', 'summary', 'industry', 'geo location', 'websites'] },
  positions: { file: 'positions.csv', required: ['company name', 'title'], columns: ['company name', 'title', 'description', 'location', 'started on', 'finished on'] },
  education: { file: 'education.csv', required: ['school name'], columns: ['school name', 'degree name', 'start date', 'end date', 'notes', 'activities'] },
  // A lone `Name` column is too generic to recognise by headers alone: it needs the file name or to be the only column.
  skills: { file: 'skills.csv', required: ['name'], columns: ['name'], exact: true },
  certifications: { file: 'certifications.csv', required: ['name', 'authority'], columns: ['name', 'authority', 'started on', 'finished on'] },
  languages: { file: 'languages.csv', required: ['name', 'proficiency'], columns: ['name', 'proficiency'] },
  projects: { file: 'projects.csv', required: ['title', 'description', 'url'], columns: ['title', 'description', 'started on', 'finished on'] },
  honors: { file: 'honors.csv', required: ['title', 'issued on'], columns: ['title', 'description', 'issued on'] },
  courses: { file: 'courses.csv', required: ['name', 'number'], columns: ['name'] },
  publications: { file: 'publications.csv', required: ['name', 'publisher'], columns: ['name', 'publisher', 'published on', 'description'] },
  volunteering: { file: 'volunteering.csv', required: ['company name', 'role'], columns: ['company name', 'role', 'cause', 'started on', 'finished on', 'description'] },
};

/** Archive paths that may hold profile data; everything else in the export (messages, connections, ads) is never extracted. */
export function isLinkedInExportEntry(path: string): boolean {
  const base = path.split('/').pop()?.toLowerCase() || '';
  return Object.values(KINDS).some((kind) => kind.file === base);
}

export type LinkedInRecord = Record<string, string>;
export type LinkedInExport = Partial<Record<Kind, LinkedInRecord[]>>;

/** Classifies one CSV by its headers (allowing a short preamble) and returns its allow-listed columns. */
export function parseLinkedInCsv(text: string, fileName = ''): { kind: Kind; records: LinkedInRecord[] } | null {
  const rows = parseCsv(text);
  const base = fileName.split('/').pop()?.toLowerCase() || '';
  for (let headerIndex = 0; headerIndex < Math.min(5, rows.length); headerIndex++) {
    const headers = rows[headerIndex].map(normalize);
    const candidates = (Object.entries(KINDS) as [Kind, typeof KINDS[Kind]][])
      .filter(([, spec]) => spec.required.every((column) => headers.includes(column)) && (!spec.exact || spec.file === base || headers.filter(Boolean).length === spec.required.length))
      // A file name breaks ties between kinds with overlapping headers (e.g. Skills `Name` vs Courses `Name, Number`).
      .sort(([, a], [, b]) => Number(b.file === base) - Number(a.file === base) || b.required.length - a.required.length);
    if (!candidates.length) continue;
    const [kind, spec] = candidates[0];
    const records = rows.slice(headerIndex + 1, headerIndex + 1 + MAX_ROWS).map((row) => Object.fromEntries(spec.columns
      .map((column) => [column, clean(row[headers.indexOf(column)], column === 'description' || column === 'summary' ? CELL_MAX : 300)])
      .filter(([, value]) => value))).filter((record) => Object.keys(record).length);
    return { kind, records };
  }
  return null;
}

const join = (parts: (string | undefined)[], separator: string) => parts.filter(Boolean).join(separator);
const period = (from?: string, to?: string) => from || to ? `${from || '?'} – ${to || 'present'}` : '';

export function linkedInSections(data: LinkedInExport): SourceSection[] {
  const p = data.profile?.[0] || {};
  return [
    { lines: [
      'LinkedIn data export (uploaded by the profile owner)',
      join([p['first name'], p['last name']], ' ') && `Name: ${join([p['first name'], p['last name']], ' ')}`,
      p.headline && `Headline: ${p.headline}`, p.industry && `Industry: ${p.industry}`,
      p['geo location'] && `Location: ${p['geo location']}`, p.summary && `About: ${p.summary}`,
      p.websites && `Websites: ${p.websites}`,
    ].filter((line): line is string => Boolean(line)) },
    { heading: 'Positions:', lines: (data.positions || []).map((r) => join([join([period(r['started on'], r['finished on']), join([r.title, r['company name']], ', '), r.location], ' · '), r.description], '\n  ')) },
    { heading: 'Education:', lines: (data.education || []).map((r) => join([join([period(r['start date'], r['end date']), join([r['degree name'], r['school name']], ', ')], ' · '), r.notes, r.activities && `Activities: ${r.activities}`], '\n  ')) },
    { heading: 'Skills:', lines: (data.skills || []).length ? [(data.skills || []).map((r) => r.name).filter(Boolean).join(', ')] : [] },
    { heading: 'Certifications:', lines: (data.certifications || []).map((r) => join([r.name, r.authority, period(r['started on'], r['finished on'])], ' · ')) },
    { heading: 'Languages:', lines: (data.languages || []).map((r) => join([r.name, r.proficiency && `(${r.proficiency})`], ' ')) },
    { heading: 'Projects:', lines: (data.projects || []).map((r) => join([join([period(r['started on'], r['finished on']), r.title], ' · '), r.description], '\n  ')) },
    { heading: 'Volunteering:', lines: (data.volunteering || []).map((r) => join([join([period(r['started on'], r['finished on']), join([r.role, r['company name']], ', '), r.cause], ' · '), r.description], '\n  ')) },
    { heading: 'Honors and awards:', lines: (data.honors || []).map((r) => join([join([r['issued on'], r.title], ' · '), r.description], '\n  ')) },
    { heading: 'Publications:', lines: (data.publications || []).map((r) => join([r.name, r.publisher, r['published on'], r.description], ' · ')) },
    { heading: 'Courses:', lines: (data.courses || []).length ? [(data.courses || []).map((r) => r.name).filter(Boolean).join(', ')] : [] },
  ];
}

/** Merges parsed files into one source text. Returns null when no file held LinkedIn profile data. */
export function buildLinkedInExportText(files: { name: string; text: string }[], budget = SOURCE_TEXT_MAX): { text: string; omitted: boolean; kinds: string[] } | null {
  const data: LinkedInExport = {};
  for (const file of files) {
    const parsed = parseLinkedInCsv(file.text, file.name);
    if (!parsed || !parsed.records.length) continue;
    data[parsed.kind] = [...(data[parsed.kind] || []), ...parsed.records].slice(0, MAX_ROWS);
  }
  const kinds = Object.keys(data);
  if (!kinds.length) return null;
  return { ...fitSections(linkedInSections(data), budget), kinds };
}
