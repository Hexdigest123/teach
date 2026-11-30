import { writeFileSync } from 'node:fs';
import { runSeeded, summaryTable } from './seeded';
import { startServices } from './services';
import { stubPorts } from './stub-ports';

// Runs the seeded-error test against the real verifier and runner and the stub providers, and
// prints the table that docs/12 records. `bun run --filter @teach/factory seeded-report [file]`.
const services = await startServices();
try {
	const results = await runSeeded(await stubPorts(services));
	const lines = results.map(
		(r) => `| ${r.case.id} | ${r.case.kind} | ${r.caught.join(', ') || '-'} |`
	);
	const text = [
		'# Seeded errors',
		'',
		'Against the stub providers and the real verifier and runner. The validator model is a stub, so the figures of G6 and G7 measure the plumbing and the rules of the stub, not a model.',
		'',
		summaryTable(results),
		'',
		'| case | kind | caught by |',
		'|---|---|---|',
		...lines,
		''
	].join('\n');
	const file = process.argv[2];
	if (file) writeFileSync(file, text);
	else console.log(text);
} finally {
	await services.stop();
}
