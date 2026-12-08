import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatDecisionSummary, formatReport } from '../scripts/external/report.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

function candidate(i, over = {}) {
  return {
    sourceId: 'drushimavodot',
    externalId: `r-${i}`,
    sourceUrl: `https://www.drushimavodot.co.il/job/r-${i}?utm_source=partner&utm_medium=jobs_feed`,
    title: `TITLE-${String(i).padStart(3, '0')}`,
    organisation: `ORG-${i}`,
    location: 'LOC',
    employmentKind: 'freelance',
    workMode: 'unknown',
    applyMode: 'external-link',
    postedAt: NOW - DAY,
    expiresAt: NOW + DAY,
    marketHint: 'israel',
    categoryHint: 'cat-a',
    excerpt: 'e'.repeat(160) + 'TAIL-BEYOND-160',
    contentHash: 'h',
    fingerprint: 'f',
    ...over,
  };
}

function input(candidates, over = {}) {
  return {
    sourceId: 'drushimavodot',
    now: NOW,
    pull: { complete: true, pages: 2, requests: 2, total: 100, listings: 100, uniqueIds: 100, skippedMalformed: 1, durationMs: 4200, attribution: { name: 'SRC', url: 'https://www.drushimavodot.co.il/' } },
    invalidRecords: 2,
    outcomes: { expired: 10, 'not-freelance-type': 80, 'anonymous-recipient': 3, 'unsafe-text': 1, duplicate: 2, candidate: candidates.length },
    candidates,
    scrub: { email: 1, phone: 2, url: 3, handle: 4, chatLink: 5, control: 6, bidi: 7 },
    countsByEmploymentType: { 'פרילנס': 5, 'משרה מלאה': 90 },
    ...over,
  };
}

test('report: pull facts, outcome counts, employment types and scrub counts', () => {
  const text = formatReport(input([candidate(1)], { expiry: { reason: 'no-previous-pull', expireCount: 0 } }));
  assert.match(text, /pages\s+2/);
  assert.match(text, /requests\s+2/);
  assert.match(text, /listings\s+100/);
  assert.match(text, /unique ids\s+100/);
  assert.match(text, /total \(feed\)\s+100/);
  assert.match(text, /complete\s+yes/);
  assert.match(text, /duration\s+4\.2 s/);
  assert.match(text, /\s90  משרה מלאה/);
  for (const [n, reason] of [[10, 'expired'], [80, 'not-freelance-type'], [3, 'anonymous-recipient'], [1, 'unsafe-text'], [2, 'duplicate'], [1, 'candidate']]) {
    assert.match(text, new RegExp(`\\s${n}  ${reason}\\n`));
  }
  assert.match(text, /email 1, phone 2, url 3, handle 4, chat link 5, control 6, bidi 7/);
  assert.match(text, /no previous pull: nothing to expire/);
});

test('report: an incomplete pull says so with the reason', () => {
  const text = formatReport(input([], { pull: { ...input([]).pull, complete: false, incompleteReason: 'next-url-rejected' } }));
  assert.match(text, /complete\s+NO \(next-url-rejected\)/);
});

test('report: at most 30 samples, no listing text beyond them', () => {
  const many = Array.from({ length: 45 }, (_, i) => candidate(i + 1));
  const text = formatReport(input(many));
  assert.equal((text.match(/^\d+\. TITLE-/gm) ?? []).length, 30);
  assert.match(text, /Sample candidates \(30 of 45/);
  assert.ok(text.includes('TITLE-030'));
  for (let i = 31; i <= 45; i++) {
    assert.ok(!text.includes(`TITLE-${String(i).padStart(3, '0')}`), `title ${i} must not appear`);
    assert.ok(!text.includes(`ORG-${i} `), `organisation ${i} must not appear`);
  }
  assert.ok(!text.includes('TAIL-BEYOND-160'), 'excerpt is cut at 160 characters');
  assert.ok(text.includes('e'.repeat(160)));
});

test('report: a sample card shows title, organisation, location, work mode, kind, date, excerpt and link', () => {
  const text = formatReport(input([candidate(1, { workMode: 'remote', employmentKind: 'project', excerpt: 'short\ntext' })]));
  assert.match(text, /1\. TITLE-001\n   ORG-1 \| LOC \| remote \| project \| posted 2026-12-07\n   short text\n   https:\/\/www\.drushimavodot\.co\.il\/job\/r-1\?utm_source=partner&utm_medium=jobs_feed/);
});

test('report: candidate counts by category, remote and age buckets', () => {
  const c = [
    candidate(1, { categoryHint: 'a', workMode: 'remote', postedAt: NOW - 3 * DAY }),
    candidate(2, { categoryHint: 'a', postedAt: NOW - 20 * DAY }),
    candidate(3, { categoryHint: 'b', workMode: 'remote', postedAt: NOW - 80 * DAY }),
  ];
  const text = formatReport(input(c));
  assert.match(text, /\s2  a\n/);
  assert.match(text, /\s1  b\n/);
  assert.match(text, /remote\s+2\n/);
  assert.match(text, /age <= 7 days\s+1\n/);
  assert.match(text, /age <= 30 days\s+2\n/);
  assert.match(text, /age <= 90 days\s+3\n/);
});

test('report: feed-controlled labels cannot inject control characters or lines', () => {
  const text = formatReport(input([candidate(1, { categoryHint: 'evil\u001b[31m\nINJECTED' })], { countsByEmploymentType: { 'x\u0000\n‮y': 1 } }));
  assert.ok(!/[\u0000-\u0009\u000B-\u001F‪-‮]/.test(text));
  assert.ok(!/^INJECTED/m.test(text));
});

test('report: zero candidates is fine', () => {
  const text = formatReport(input([]));
  assert.match(text, /Candidates \(0\)/);
  assert.match(text, /Sample candidates \(0 of 0/);
});

// ------------------------------------------------------------ the script refuses before any network access
// Every case below must exit before the first fetch; a case that reached the network would be a bug, so none of
// them passes a valid source together with an acceptable --out path.

function ingest(args) {
  return spawnSync(process.execPath, ['--experimental-transform-types', 'scripts/external/ingest.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
}

test('ingest: --commit needs --project and --actor, and exits 2 before any access', () => {
  for (const args of [
    ['drushimavodot', '--commit'],
    ['drushimavodot', '--commit', '--actor', 'or'],
    ['drushimavodot', '--commit', '--project', 'some-project'],
    ['drushimavodot', '--commit', '--project', 'some-project', '--actor', 'bad actor!'],
    ['drushimavodot', '--commit', '--project', 'p', '--actor', 'or', '--classify'],
    ['drushimavodot', '--commit', '--project', 'p', '--actor', 'or', '--out', '/tmp/x.txt'],
    ['drushimavodot', '--project', 'p'],
    ['drushimavodot', '--project'],
    ['drushimavodot', '--commit', '--bogus'],
  ]) {
    const r = ingest(args);
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /usage: /);
    assert.equal(r.stdout, '');
  }
});

test('ingest: --classify and --commit refuse when the model is not configured, before any access', () => {
  const env = { ...process.env };
  delete env.VERTEX_MODEL_ID;
  delete env.GOOGLE_CLOUD_PROJECT;
  for (const args of [['drushimavodot', '--classify'], ['drushimavodot', '--commit', '--project', 'p', '--actor', 'or']]) {
    const r = spawnSync(process.execPath, ['--experimental-transform-types', 'scripts/external/ingest.ts', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 20_000, env });
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /VERTEX_MODEL_ID/);
  }
});

test('ingest: the usage line names the commit and classify options', () => {
  const r = ingest(['drushimavodot', '--bogus']);
  assert.match(r.stderr, /--classify/);
  assert.match(r.stderr, /--commit --project <gcp-project-id> --actor <name>/);
});

test('report: decision summary prints counts and codes only', () => {
  const text = formatDecisionSummary({
    candidates: 5, classified: 4, failures: 1,
    decisions: [{ outcome: 'active' }, { outcome: 'held', reasons: ['low-confidence', 'flagged'] }, { outcome: 'held', reasons: ['low-confidence'] }, { outcome: 'reject' }],
  });
  assert.match(text, /4 of 5 candidates/);
  assert.match(text, /held: 2/);
  assert.match(text, /low-confidence: 2/);
  assert.match(text, /flagged: 1/);
  assert.match(formatDecisionSummary({ candidates: 0, classified: 0, failures: 0, decisions: [] }), /\(none\)/);
});

test('ingest: --out inside the repository is refused, and nothing is written', () => {
  const inside = join(ROOT, 'external-report-test-output.txt');
  const r = ingest(['drushimavodot', '--out', inside]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /inside the repository/);
  assert.equal(existsSync(inside), false);
  assert.equal(ingest(['drushimavodot', '--out', 'scripts/x.txt']).status, 2, 'relative path inside the repo');
  assert.equal(ingest(['drushimavodot', '--out', 'x.txt']).status, 2, 'repo root as cwd');
  const dotdot = join(tmpdir(), '..', ROOT, 'x.txt');
  assert.equal(ingest(['drushimavodot', '--out', dotdot]).status, 2, 'a path that climbs out and back in');
  assert.equal(existsSync(join(ROOT, 'x.txt')), false);
});

test('ingest: unknown source, unknown option, missing source, missing --out value and extra argument exit 2 with usage', () => {
  for (const args of [['nope'], ['drushimavodot', '--bogus'], [], ['drushimavodot', '--out'], ['drushimavodot', 'extra']]) {
    const r = ingest(args);
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /usage: /);
  }
});

test('report: prints the count of pay figures dropped for being under the monthly floor', () => {
  assert.match(formatReport(input([], { payDropped: 7 })), /\n\s+7  pay figure below the monthly floor, not shown/);
  assert.doesNotMatch(formatReport(input([])), /monthly floor/);
});
