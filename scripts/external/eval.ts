// Classifier eval over the synthetic gold set (plan 6.6). Calls the REAL model: run it deliberately, never in CI.
//
//   VERTEX_MODEL_ID=<id> GOOGLE_CLOUD_PROJECT=<project> \
//   node --experimental-transform-types scripts/external/eval.ts [--source drushimavodot] [--commit --project <id> --actor <name>]
//
// Prints the metrics and the model used; exits 1 below the thresholds. `--commit` stores the result in externalSources/<id>.eval.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyListing, EXTERNAL_CLASSIFY_PROMPT_VERSION, type ExternalClassification } from '../../src/lib/external/classify.ts';
import { evaluate, meetsThresholds, MARKET_ACCURACY_THRESHOLD, MAX_UNSAFE_PUBLISHED, PRECISION_THRESHOLD, type GoldItem } from '../../src/lib/external/eval.ts';
import type { ExternalCandidate } from '../../src/lib/external/types.ts';
import { Timestamp } from 'firebase-admin/firestore';
import { fail, openFirestore, parseCli } from '../headhunters/cli.ts';
import { makeScriptGenerate } from './vertex.ts';

const GOLD = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'fixtures', 'external', 'gold', 'gold.json');
const SOURCES = ['drushimavodot'];
const CONCURRENCY = 3;

async function main() {
  const parsed = parseCli(process.argv.slice(2), ['project', 'actor', 'source'], ['commit']);
  if (!parsed.ok) fail(`${parsed.error}\nusage: eval.ts [--source <id>] [--commit --project <id> --actor <name>]`);
  const { options } = parsed;
  const sourceId = options.values.get('source') ?? 'drushimavodot';
  if (!SOURCES.includes(sourceId)) fail(`Unknown source: ${sourceId}`);
  // Every argument is checked before the first model call.
  const actor = options.values.get('actor');
  if (options.commit) {
    if (!options.values.get('project')) fail('--commit needs an explicit --project <gcp-project-id>.');
    if (!actor || !/^[A-Za-z0-9_.@-]{1,64}$/.test(actor)) fail('--actor <name> is required with --commit (letters, digits, . _ - @).');
  }
  const gold = (JSON.parse(readFileSync(GOLD, 'utf8')) as { items: GoldItem[] }).items;
  const { generate, model } = makeScriptGenerate();

  const answers: Array<ExternalClassification | null> = new Array(gold.length).fill(null);
  const failures: Record<string, number> = {};
  let next = 0;
  let usedModel = model;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < gold.length) {
      const index = next++;
      const result = await classifyListing(gold[index]!.candidate as ExternalCandidate, { generate, promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION, model });
      if (result.ok) { answers[index] = result.classification; usedModel = result.model; } else failures[result.reason] = (failures[result.reason] ?? 0) + 1;
    }
  }));

  const metrics = evaluate(gold, answers);
  const pass = meetsThresholds(metrics);
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log(`Prompt version: ${EXTERNAL_CLASSIFY_PROMPT_VERSION}   model: ${usedModel}`);
  console.log(`Listings: ${metrics.total}, classified: ${metrics.classified}, failures: ${JSON.stringify(failures)}`);
  console.log(`Precision (freelance, contract, project): ${pct(metrics.precision)} (need ${pct(PRECISION_THRESHOLD)}); exact kind ${pct(metrics.exactKindPrecision)}`);
  console.log(`Market accuracy: ${pct(metrics.marketAccuracy)} (need ${pct(MARKET_ACCURACY_THRESHOLD)})`);
  console.log(`Unsafe published (anonymous or CV pool): ${metrics.unsafePublished} (need ${MAX_UNSAFE_PUBLISHED}); wrong published: ${metrics.wrongPublished}; missed publishable: ${metrics.missedPublishable}`);
  console.log(pass ? 'PASS' : 'FAIL');

  if (options.commit) {
    const db = openFirestore(options.values.get('project')!);
    const evalRecord = { promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION, at: Timestamp.now(), precision: metrics.precision, marketAccuracy: metrics.marketAccuracy, unsafePublished: metrics.unsafePublished };
    await db.collection('externalSources').doc(sourceId).set({ eval: evalRecord }, { merge: true });
    console.log(`Stored externalSources/${sourceId}.eval (by script:${actor}).`);
  } else console.log('Dry run: nothing was stored. Re-run with --commit --project <id> --actor <name> to store the result.');
  process.exit(pass ? 0 : 1);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
