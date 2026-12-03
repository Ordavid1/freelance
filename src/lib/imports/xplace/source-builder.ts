// Builds the labelled `sourceText` of a captured profile under a hard character budget.
// Pure and isomorphic: no I/O, so the budget logic is unit-tested on its own.

import { fitSections, SOURCE_TEXT_MAX, type SourceSection } from '@/lib/imports/source-text';

export { fitSections, SOURCE_TEXT_MAX, type SourceSection };

/** Cleaned profile facts, already capped by the ingest validation. */
export type ProfileFacts = {
  url: string;
  headline: string; slogan: string; location: string; about: string;
  languages: { name: string; level: string }[];
  expertise: { industry: string; name: string; description: string }[];
  employment: { period: string; position: string; company: string; description: string }[];
  education: { period: string; degree: string; institution: string; description: string }[];
  otherSections: { section: string; entries: string[] }[];
  links: { url: string; title: string; description: string }[];
};

const join = (parts: string[], separator: string) => parts.filter(Boolean).join(separator);

/**
 * Priority order: header and about, employment, education, expertise (industry and name lines first, then
 * their descriptions), languages, links, other sections. English labels, like the Dribbble source.
 */
export function profileSections(f: ProfileFacts): SourceSection[] {
  return [
    { lines: [
      'XPlace profile (captured from the owner\'s own page)',
      `Profile URL: ${f.url}`,
      f.headline && `Headline: ${f.headline}`,
      f.slogan && `Slogan: ${f.slogan}`,
      f.location && `Location: ${f.location}`,
      f.about && `About: ${f.about}`,
    ].filter((line): line is string => Boolean(line)) },
    { heading: 'Employment:', lines: f.employment.map((e) => join([join([e.period, join([e.position, e.company], ', ')], ' · '), e.description], '\n  ')) },
    { heading: 'Education:', lines: f.education.map((e) => join([join([e.period, join([e.degree, e.institution], ', ')], ' · '), e.description], '\n  ')) },
    { heading: 'Expertise:', lines: f.expertise.map((e) => join([e.industry, e.name], ': ')) },
    { heading: 'Expertise details:', lines: f.expertise.filter((e) => e.description).map((e) => `${e.name || e.industry}: ${e.description}`) },
    { heading: 'Languages:', lines: f.languages.map((l) => join([l.name, l.level && `(${l.level})`], ' ')) },
    { heading: 'Links:', lines: f.links.map((l) => join([l.title, l.url, l.description], ' · ')) },
    ...f.otherSections.map((s) => ({ heading: `${s.section}:`, lines: s.entries })),
  ];
}

export function buildProfileSourceText(facts: ProfileFacts, budget: number = SOURCE_TEXT_MAX): { text: string; omitted: boolean } {
  return fitSections(profileSections(facts), budget);
}
