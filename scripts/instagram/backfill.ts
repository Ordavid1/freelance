// One-time backfill of past projects to Instagram (docs/instagram-autopost.md). Logic lives in
// src/lib/instagram/backfill.ts (tested against the fake Firestore).
//
//   node --experimental-transform-types scripts/instagram/backfill.ts --project <gcp-project-id> --slugs a,b,c --spacing-minutes 30 [--commit]
//
// Dry run by default: every slug is checked and described; only `--commit` writes. The order of --slugs is the publishing
// order. Run it only once the backfill-aware app is deployed: an older app drops closed projects for good.
import { backfillInstagramPosts } from '../../src/lib/instagram/backfill.ts';
import { fail, openFirestore, parseCli } from '../headhunters/cli.ts';

const USAGE = 'usage: backfill.ts --project <gcp-project-id> --slugs a,b,c --spacing-minutes <whole number, 1 or more> [--commit]';

async function main() {
  const parsed = parseCli(process.argv.slice(2), ['project', 'slugs', 'spacing-minutes'], ['commit']);
  if (!parsed.ok) return fail(`${parsed.error}\n${USAGE}`);
  const { project, commit, values } = parsed.options;
  const slugs = (values.get('slugs') ?? '').split(',').map((slug) => slug.trim()).filter(Boolean);
  const spacing = values.get('spacing-minutes') ?? '';
  if (slugs.length === 0) return fail(`--slugs is required.\n${USAGE}`);
  if (!/^[1-9][0-9]{0,4}$/.test(spacing)) return fail(`--spacing-minutes is required.\n${USAGE}`);
  if (!project) return fail(`--project <gcp-project-id> is required (or set GOOGLE_CLOUD_PROJECT).\n${USAGE}`);

  console.log(`Mode: ${commit ? 'COMMIT' : 'DRY RUN'}`);
  const results = await backfillInstagramPosts(openFirestore(project), slugs, { spacingMs: Number(spacing) * 60_000, now: Date.now(), commit });
  for (const result of results) {
    if (!result.ok) console.log(`  ${result.slug}: REFUSED ${result.reason}`);
    else console.log(`  ${result.slug}: [${result.status}] due ${new Date(result.nextAt).toISOString()}${result.applied ? ' queued' : ' (dry run)'}${result.importedFrom ? `  NOTE: imported from ${result.importedFrom}` : ''}\n      ${result.title}`);
  }
  if (results.some((result) => !result.ok)) process.exitCode = 1;
  if (!commit) console.log('Dry run: nothing was written. Re-run with --commit to queue.');
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
