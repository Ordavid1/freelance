// One run of an external listings source.
//
//   node --experimental-transform-types scripts/external/ingest.ts drushimavodot [--out <file>] [--classify] [--unnamed-employer review]
//   node --experimental-transform-types scripts/external/ingest.ts drushimavodot --commit --project <gcp-project-id> --actor <name>
//
// Dry run (default): fetch, normalise, prefilter, print the report. Writes nothing to any store. `--classify` also
// calls the model once per candidate (at most MAX_MODEL_CALLS_PER_RUN) and prints what each decision would be.
// `--unnamed-employer review` shows a dry run as if the source's setting were `review` (default `hold`, like an unset source);
// a real run always uses the setting stored on the source.
// `--commit` is the same `runSource` the Scheduler route uses, with real effects; it needs `externalSources/<id>` with
// `enabled: true` (create it with `review.ts source <id> --enable --commit --actor <name>`).
// `--out` refuses any path inside the repository tree (reports hold listing text and must not be committed).
// All argument checks run before the first network request or Firestore access.
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_URL } from '../../src/lib/seo/site.ts';
import { createLocalHostSpacer, externalFetchJson, externalUserAgent } from '../../src/lib/external/fetch.ts';
import { HOSTS, planExpiry, runDrushimavodotPull } from '../../src/lib/external/sources/drushimavodot.ts';
import { classifyListing, EXTERNAL_CLASSIFY_PROMPT_VERSION } from '../../src/lib/external/classify.ts';
import type { ClassifyOutcome } from '../../src/lib/external/classify.ts';
import { decide } from '../../src/lib/external/decide.ts';
import type { UnnamedEmployerSetting } from '../../src/lib/external/decide.ts';
import { getAdapter } from '../../src/lib/external/registry.ts';
import { MAX_MODEL_CALLS_PER_RUN, MAX_PARALLEL_CLASSIFY, runSource } from '../../src/lib/external/run.ts';
import type { RunLogEntry } from '../../src/lib/external/run.ts';
import { getSource } from '../../src/lib/external/store.ts';
import type { ExternalCandidate } from '../../src/lib/external/types.ts';
import { formatDecisionSummary, formatReport } from './report.ts';

const SOURCES = ['drushimavodot'] as const;
const USAGE = `usage: node --experimental-transform-types scripts/external/ingest.ts <${SOURCES.join('|')}> [--out <file>] [--classify] [--unnamed-employer review] | --commit --project <gcp-project-id> --actor <name>`;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function usageError(message: string): never {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exit(2);
}

type Parsed = { source: string; out: string | null; commit: boolean; classify: boolean; project: string | null; actor: string | null; unnamedEmployer: UnnamedEmployerSetting | null };

function valueOf(argv: string[], i: number, flag: string): string {
  const v = argv[i];
  if (v === undefined || v === '' || v.startsWith('--')) usageError(`${flag} needs a value`);
  return v;
}

function parseArgs(argv: string[]): Parsed {
  let source: string | null = null;
  let out: string | null = null;
  let commit = false;
  let classify = false;
  let project: string | null = null;
  let actor: string | null = null;
  let unnamedEmployer: UnnamedEmployerSetting | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--commit') commit = true;
    else if (a === '--classify') classify = true;
    else if (a === '--project') {
      if (project !== null) usageError('--project given twice');
      project = valueOf(argv, ++i, '--project');
    } else if (a === '--actor') {
      if (actor !== null) usageError('--actor given twice');
      actor = valueOf(argv, ++i, '--actor');
    } else if (a === '--unnamed-employer') {
      if (unnamedEmployer !== null) usageError('--unnamed-employer given twice');
      const value = valueOf(argv, ++i, '--unnamed-employer');
      if (value !== 'review') usageError('--unnamed-employer takes review (the default is hold)');
      unnamedEmployer = value;
    } else if (a === '--out') {
      const v = argv[++i];
      if (v === undefined || v === '' || v.startsWith('--')) usageError('--out needs a file path');
      if (out !== null) usageError('--out given twice');
      out = v;
    } else if (a.startsWith('--')) usageError(`unknown option: ${a}`);
    else if (source === null) source = a;
    else usageError(`unexpected argument: ${a}`);
  }
  if (source === null) usageError('a source is required');
  return { source, out, commit, classify, project, actor, unnamedEmployer };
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

const ACTOR_PATTERN = /^[A-Za-z0-9_.@-]{1,64}$/;

/** Counts-only log lines: only numbers, booleans, short strings and null survive, so no listing text can be printed. */
function printLog(entry: RunLogEntry): void {
  const safe = Object.fromEntries(Object.entries(entry).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) || v === null));
  process.stdout.write(`${JSON.stringify(safe)}\n`);
}

async function commitRun(args: Parsed): Promise<void> {
  const adapter = getAdapter(args.source);
  if (!adapter) usageError(`unknown source: ${args.source}`);
  // Vertex settings are checked before any Firestore or network access (exit 2 when VERTEX_MODEL_ID or GOOGLE_CLOUD_PROJECT is missing).
  const { makeScriptGenerate } = await import('./vertex.ts');
  const { openFirestore } = await import('../headhunters/cli.ts');
  const { generate, model } = makeScriptGenerate();
  const db = openFirestore(args.project as string);

  const source = await getSource(db, args.source);
  if (!source || source.enabled !== true) {
    process.stderr.write(`externalSources/${args.source} ${source ? 'is not enabled' : 'does not exist'}. Create or enable it first: node --experimental-transform-types scripts/external/review.ts source ${args.source} --enable --project ${args.project} --commit --actor ${args.actor}\n`);
    process.exit(2);
  }

  const acquireSlot = createLocalHostSpacer(2000);
  const userAgent = externalUserAgent(SITE_URL);
  const summary = await runSource(adapter, {
    db,
    fetchJson: (url) => externalFetchJson(url, { adapterHosts: adapter.hosts, userAgent, acquireSlot }),
    // The script is operator-run, so the shared daily model budget (consumeGlobalBudget, spent by the route) is not consumed
    // here; the per-run cap of MAX_MODEL_CALLS_PER_RUN inside runSource still bounds the calls.
    classify: (candidate) => classifyListing(candidate, { generate, promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION, model }),
    now: () => Date.now(),
    owner: `script:${args.actor}`,
    log: printLog,
    revalidate: () => process.stdout.write('note: the public cache refreshes on its own within two minutes; nothing to revalidate from a script\n'),
    promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION,
  });
  process.stdout.write(`${JSON.stringify({ event: 'external_run_summary', ...summary })}\n`);
  if (!summary.ok) process.exitCode = 1;
}

/** Dry-run classification: what each candidate would become. Counts only; no listing text. */
async function classifyDryRun(candidates: readonly ExternalCandidate[], unnamedEmployer: UnnamedEmployerSetting): Promise<string> {
  const { makeScriptGenerate } = await import('./vertex.ts');
  const { generate, model } = makeScriptGenerate();
  const batch = candidates.slice(0, MAX_MODEL_CALLS_PER_RUN);
  const outcomes: ClassifyOutcome[] = new Array(batch.length);
  let next = 0;
  await Promise.all(Array.from({ length: MAX_PARALLEL_CLASSIFY }, async () => {
    while (next < batch.length) {
      const index = next++;
      outcomes[index] = await classifyListing(batch[index] as ExternalCandidate, { generate, promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION, model });
    }
  }));
  const decisions = batch.map((candidate, index) => {
    const outcome = outcomes[index] as ClassifyOutcome;
    // autoPublish true shows the model-driven outcome; with auto-publish off, every `active` becomes held `review-required`.
    return decide({
      candidate, classification: outcome.ok ? outcome.classification : null, suppressed: false,
      source: { paused: false, autoPublish: true, unnamedEmployer, hosts: HOSTS }, existing: null, classifyAttempts: 1,
    });
  });
  return formatDecisionSummary({ candidates: candidates.length, classified: batch.length, decisions, failures: outcomes.filter((o) => !o.ok).length });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!(SOURCES as readonly string[]).includes(args.source)) usageError(`unknown source: ${args.source}`);
  if (args.commit) {
    if (args.project === null) usageError('--commit needs --project <gcp-project-id>');
    if (args.actor === null || !ACTOR_PATTERN.test(args.actor)) usageError('--commit needs --actor <name> (letters, digits, . _ - @)');
    if (args.classify) usageError('--classify is for the dry run only; --commit always classifies');
    if (args.out !== null) usageError('--out is for the dry run only');
    if (args.unnamedEmployer !== null) usageError('--unnamed-employer is for the dry run only; a real run uses the setting stored on the source (review.ts source <id> --unnamed-employer)');
    await commitRun(args);
    return;
  }
  if (args.project !== null || args.actor !== null) usageError('--project and --actor are only used with --commit');
  if (args.out !== null && insideRepo(args.out)) {
    process.stderr.write(`--out refused: ${resolve(args.out)} is inside the repository tree\n`);
    process.exit(2);
  }
  if (args.classify) {
    // Refuse before the first request when the model is not configured.
    const { vertexSettings } = await import('./vertex.ts');
    vertexSettings();
  }

  const acquireSlot = createLocalHostSpacer(2000);
  const userAgent = externalUserAgent(SITE_URL);
  const result = await runDrushimavodotPull({
    fetchJson: (url) => externalFetchJson(url, { adapterHosts: HOSTS, userAgent, acquireSlot }),
    now: () => Date.now(),
    unnamedEmployer: args.unnamedEmployer ?? 'hold',
  });

  // Slice 1 keeps no previous pull, so nothing can be expired yet.
  const plan = planExpiry({ storedIds: [], lastCompleteCount: null, pull: { complete: result.pull.complete, ids: result.idSet } });
  const report = formatReport({ ...result, expiry: { reason: result.pull.complete ? plan.reason : 'incomplete-pull', expireCount: plan.expireIds.length, ...(plan.error ? { error: plan.error } : {}) } });
  process.stdout.write(report);
  if (args.classify) process.stdout.write(await classifyDryRun(result.candidates, args.unnamedEmployer ?? 'hold'));
  if (args.out !== null) {
    writeFileSync(resolve(args.out), report, { encoding: 'utf8', mode: 0o600 });
    process.stderr.write(`report written to ${resolve(args.out)}\n`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`ingest failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
