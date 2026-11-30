import { readFileSync, writeFileSync } from 'node:fs';
import type { EvaluationCase } from './evaluate';
import { buildReportText } from './report';

// bun run evaluate              prints the report
// bun run evaluate -- --write   also writes tests/fixtures/handwriting/REPORT.md
const directory = new URL('../../../tests/fixtures/handwriting/', import.meta.url);
const cases = JSON.parse(
	readFileSync(new URL('cases.json', directory), 'utf8')
) as EvaluationCase[];
const page = { mediaType: 'image/png', bytes: readFileSync(new URL('page.png', directory)) };

const text = await buildReportText(cases, page);
console.log(text);
if (process.argv.includes('--write')) writeFileSync(new URL('REPORT.md', directory), text);
