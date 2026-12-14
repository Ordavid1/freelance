// Review external listings: read held listings in the terminal, approve, reject, restore, take down, handle reports and
// switch a source on or off. Logic lives in src/lib/external/review.ts (tested against the fake Firestore).
//
//   node --experimental-transform-types scripts/external/review.ts list --project <gcp-project-id> [--status held|active] [--reason <code>] [--audit]
//   node --experimental-transform-types scripts/external/review.ts approve <slug...> --project <id> [--commit --actor <name>]
//   node --experimental-transform-types scripts/external/review.ts reject <slug...> | restore <slug> | remove <slug> --reason "..."
//   node --experimental-transform-types scripts/external/review.ts reports | resolve-report <id> --action remove|dismiss | stats
//   node --experimental-transform-types scripts/external/review.ts audit <slug...> --result ok|bad
//   node --experimental-transform-types scripts/external/review.ts source <id> --enable|--disable|--pause <reason>|--resume|--reset-baseline|--auto-publish on|off|--cadence <minutes>|default|--unnamed-employer review|hold
//
// Dry run by default: decisions are checked and described; only `--commit --actor <name>` writes. `list` prints to the
// terminal only and has no option to write a file: listing text must never land in a repository path.
import { getAdapter } from '../../src/lib/external/registry.ts';
import { approve, auditListings, listForReview, listReportsForReview, reject, remove, resolveReport, restore, setSource, stats, type SlugResult, type SourceOp } from '../../src/lib/external/review.ts';
import { fail, openFirestore, parseCli } from '../headhunters/cli.ts';

const USAGE = [
  'usage: review.ts <subcommand> --project <gcp-project-id> [--source <id>] [--commit --actor <name>]',
  '  list [--status held|active] [--reason <code>] [--audit]   approve <slug...>   reject <slug...>   restore <slug>',
  '  remove <slug> --reason "..."   reports   resolve-report <id> --action remove|dismiss   stats',
  '  audit <slug...> --result ok|bad   (bad removes the listing and turns auto-publish off)',
  '  source <id> --enable | --disable | --pause <reason> | --resume | --reset-baseline | --auto-publish on|off | --cadence <minutes>|default | --unnamed-employer review|hold',
].join('\n');
function usageFail(message: string): never { return fail(`${message}\n${USAGE}`); }

/** Everything is checked before the first Firestore call; unknown input exits 2. */
function parseArguments(argv: string[]) {
  const [command, ...rest] = argv;
  if (!command || command.startsWith('--')) return usageFail('A subcommand is required.');
  const positionals: string[] = [];
  const optionArgs: string[] = [];
  const valueOptions = ['project', 'source', 'actor', 'status', 'reason', 'action', 'pause', 'auto-publish', 'result', 'cadence', 'unnamed-employer'];
  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index]!;
    if (argument.startsWith('--')) {
      optionArgs.push(argument);
      if (valueOptions.includes(argument.slice(2)) && rest[index + 1] !== undefined) optionArgs.push(rest[++index]!);
    } else positionals.push(argument);
  }
  const parsed = parseCli(optionArgs, valueOptions, ['commit', 'audit', 'enable', 'disable', 'resume', 'reset-baseline']);
  if (!parsed.ok) return usageFail(parsed.error);
  return { command, positionals, options: parsed.options };
}

const describe = (result: SlugResult) => result.ok
  ? `  ${result.slug}: ${result.from} -> ${result.to}${result.applied ? '' : ' (dry run)'}`
  : `  ${result.slug}: REFUSED ${result.code}${result.detail ? ` (${result.detail})` : ''}`;

async function main() {
  const { command, positionals, options } = parseArguments(process.argv.slice(2));
  const { values } = options;
  const commands = ['list', 'approve', 'reject', 'audit', 'restore', 'remove', 'reports', 'resolve-report', 'source', 'stats'];
  if (!commands.includes(command)) usageFail(`Unknown subcommand: ${command}`);

  // Argument shape, before any Firestore access.
  if (['approve', 'reject', 'audit'].includes(command) && positionals.length === 0) usageFail(`${command} needs at least one slug.`);
  if (['restore', 'remove'].includes(command) && positionals.length !== 1) usageFail(`${command} needs exactly one slug.`);
  if (command === 'remove' && !values.get('reason')) usageFail('remove needs --reason "...".');
  if (command === 'audit' && !['ok', 'bad'].includes(values.get('result') ?? '')) usageFail('audit needs --result ok|bad.');
  if (command === 'resolve-report') {
    if (positionals.length !== 1) usageFail('resolve-report needs one report id.');
    if (!['remove', 'dismiss'].includes(values.get('action') ?? '')) usageFail('resolve-report needs --action remove|dismiss.');
  }
  if (command === 'list') {
    const status = values.get('status');
    if (status !== undefined && status !== 'held' && status !== 'active') usageFail('--status must be held or active.');
  }
  let sourceOp: SourceOp | undefined;
  let sourceId = values.get('source') ?? 'drushimavodot';
  if (command === 'source') {
    if (positionals.length !== 1) usageFail('source needs a source id.');
    sourceId = positionals[0]!;
    const ops: SourceOp[] = [];
    if (options.flags.has('enable')) ops.push({ kind: 'enable' });
    if (options.flags.has('disable')) ops.push({ kind: 'disable' });
    if (options.flags.has('resume')) ops.push({ kind: 'resume' });
    if (options.flags.has('reset-baseline')) ops.push({ kind: 'reset-baseline' });
    if (values.has('pause')) ops.push({ kind: 'pause', reason: values.get('pause')! });
    if (values.has('auto-publish')) {
      const value = values.get('auto-publish');
      if (value !== 'on' && value !== 'off') usageFail('--auto-publish takes on or off.');
      ops.push({ kind: 'autoPublish', on: value === 'on' });
    }
    if (values.has('cadence')) {
      const value = values.get('cadence')!;
      if (value !== 'default' && !/^[0-9]+$/.test(value)) usageFail('--cadence takes a whole number of minutes or default.');
      ops.push({ kind: 'cadence', minutes: value === 'default' ? 'default' : Number(value) });
    }
    if (values.has('unnamed-employer')) {
      const value = values.get('unnamed-employer');
      if (value !== 'review' && value !== 'hold') usageFail('--unnamed-employer takes review or hold.');
      ops.push({ kind: 'unnamedEmployer', value });
    }
    if (ops.length !== 1) usageFail('source needs exactly one of --enable, --disable, --pause <reason>, --resume, --reset-baseline, --auto-publish on|off, --cadence <minutes>|default, --unnamed-employer review|hold.');
    sourceOp = ops[0];
  }
  if (!getAdapter(sourceId)) usageFail(`Unknown source: ${sourceId}`);
  if (!options.project) usageFail('--project <gcp-project-id> is required (or set GOOGLE_CLOUD_PROJECT).');
  const actor = values.get('actor');
  if (options.commit && (!actor || !/^[A-Za-z0-9_.@-]{1,64}$/.test(actor))) usageFail('--actor <name> is required with --commit (letters, digits, . _ - @).');
  const context = { actor: actor ?? 'dry-run', now: Date.now(), commit: options.commit };
  const mode = options.commit ? 'COMMIT' : 'DRY RUN';
  const db = openFirestore(options.project);

  if (command === 'list') {
    const items = await listForReview(db, { sourceId, status: values.get('status') as 'held' | 'active' | undefined, reason: values.get('reason') ?? undefined, audit: options.flags.has('audit') });
    console.log(`${items.length} listing(s) of ${sourceId}:`);
    for (const item of items) {
      console.log(`${item.slug}  [${item.status}]${item.audit ? `  audit: ${item.audit}` : ''}${item.reviewedBy ? `  reviewed by ${item.reviewedBy}` : ''}`);
      console.log(`    ${item.title} | ${item.organisation} | ${item.location} | category: ${item.category}`);
      console.log(`    kind ${item.kind} market ${item.market} work ${item.workMode} recipientNamed ${item.recipientNamed} language ${item.language} confidence ${item.confidence}`);
      console.log(`    flags: ${item.flags.join(', ') || '-'}  hold: ${item.holdReasons.join(', ') || '-'}`);
      console.log(`    ${item.link}`);
    }
  } else if (command === 'approve' || command === 'reject') {
    console.log(`Mode: ${mode}`);
    const results = await (command === 'approve' ? approve : reject)(db, positionals, context);
    results.forEach((result) => console.log(describe(result)));
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  } else if (command === 'audit') {
    console.log(`Mode: ${mode}`);
    const results = await auditListings(db, positionals, { ...context, result: values.get('result') as 'ok' | 'bad' });
    results.forEach((result) => console.log(describe(result)));
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  } else if (command === 'restore') {
    console.log(`Mode: ${mode}`);
    const result = await restore(db, positionals[0]!, context);
    console.log(describe(result));
    console.log('Restore removes the suppression (and a blanked takedown shell); the listing returns on the next run if it is still in the feed.');
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'remove') {
    console.log(`Mode: ${mode}`);
    const result = await remove(db, positionals[0]!, { ...context, reason: values.get('reason')! });
    console.log(describe(result));
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'reports') {
    const reports = await listReportsForReview(db);
    console.log(`${reports.length} open report(s):`);
    for (const { id, report } of reports) console.log(`  ${id}  ${new Date(report.createdAt).toISOString()}  ${report.kind}  ${report.slug}\n      ${report.message}${report.contact ? `\n      contact: ${report.contact}` : ''}`);
  } else if (command === 'resolve-report') {
    console.log(`Mode: ${mode}`);
    const result = await resolveReport(db, positionals[0]!, { ...context, action: values.get('action') as 'remove' | 'dismiss' });
    console.log(result.ok ? `  ${result.id}: ${result.action}${result.applied ? '' : ' (dry run)'}` : `  ${result.id}: REFUSED ${result.code}`);
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'source') {
    console.log(`Mode: ${mode}`);
    const result = await setSource(db, sourceId, sourceOp!, context);
    console.log(result.ok ? `  ${sourceId}: ${result.change}${result.applied ? '' : ' (dry run)'}` : `  ${sourceId}: REFUSED ${result.code}`);
    if (!result.ok) process.exitCode = 1;
  } else {
    console.log(JSON.stringify(await stats(db, sourceId), null, 2));
  }
  if (!options.commit && command !== 'list' && command !== 'reports' && command !== 'stats') console.log('Dry run: nothing was written. Re-run with --commit --actor <name> to apply.');
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
