// Dry run of an external listings source: fetch, normalise, prefilter, print the report. Writes nothing to any store.
//
//   node --experimental-transform-types scripts/external/ingest.ts drushimavodot [--out <file>]
//
// `--out` refuses any path inside the repository tree (reports hold listing text and must not be committed).
// All argument checks run before the first network request.
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_URL } from '../../src/lib/seo/site.ts';
import { createLocalHostSpacer, externalFetchJson, externalUserAgent } from '../../src/lib/external/fetch.ts';
import { HOSTS, planExpiry, runDrushimavodotPull } from '../../src/lib/external/sources/drushimavodot.ts';
import { formatReport } from './report.ts';

const SOURCES = ['drushimavodot'] as const;
const USAGE = `usage: node --experimental-transform-types scripts/external/ingest.ts <${SOURCES.join('|')}> [--out <file>]`;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function usageError(message: string): never {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exit(2);
}

type Parsed = { source: string; out: string | null; commit: boolean };

function parseArgs(argv: string[]): Parsed {
  let source: string | null = null;
  let out: string | null = null;
  let commit = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--commit') commit = true;
    else if (a === '--out') {
      const v = argv[++i];
      if (v === undefined || v === '' || v.startsWith('--')) usageError('--out needs a file path');
      if (out !== null) usageError('--out given twice');
      out = v;
    } else if (a.startsWith('--')) usageError(`unknown option: ${a}`);
    else if (source === null) source = a;
    else usageError(`unexpected argument: ${a}`);
  }
  if (source === null) usageError('a source is required');
  return { source, out, commit };
}

/** Resolves symlinks through the deepest existing ancestor, so a link into the repo cannot hide a path. */
function realTarget(path: string): string {
  const abs = resolve(path);
  let probe = abs;
  const tail: string[] = [];
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) return abs;
    tail.unshift(basename(probe));
    probe = parent;
  }
  return resolve(realpathSync(probe), ...tail);
}

function insideRepo(path: string): boolean {
  const rel = relative(realpathSync(REPO_ROOT), realTarget(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.commit) {
    process.stderr.write('--commit: not available in slice 1\n');
    process.exit(2);
  }
  if (!(SOURCES as readonly string[]).includes(args.source)) usageError(`unknown source: ${args.source}`);
  if (args.out !== null && insideRepo(args.out)) {
    process.stderr.write(`--out refused: ${resolve(args.out)} is inside the repository tree\n`);
    process.exit(2);
  }

  const acquireSlot = createLocalHostSpacer(2000);
  const userAgent = externalUserAgent(SITE_URL);
  const result = await runDrushimavodotPull({
    fetchJson: (url) => externalFetchJson(url, { adapterHosts: HOSTS, userAgent, acquireSlot }),
    now: () => Date.now(),
  });

  // Slice 1 keeps no previous pull, so nothing can be expired yet.
  const plan = planExpiry({ previousCompleteIds: null, pull: { complete: result.pull.complete, ids: result.idSet } });
  const report = formatReport({ ...result, expiry: { reason: result.pull.complete ? plan.reason : 'incomplete-pull', expireCount: plan.expireIds.length, ...(plan.error ? { error: plan.error } : {}) } });
  process.stdout.write(report);
  if (args.out !== null) {
    writeFileSync(resolve(args.out), report, { encoding: 'utf8', mode: 0o600 });
    process.stderr.write(`report written to ${resolve(args.out)}\n`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`ingest failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
