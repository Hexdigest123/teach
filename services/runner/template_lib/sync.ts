// Rewrites packages/core/src/gates/library.ts from template_lib.py: `bun services/runner/template_lib/sync.ts`.
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('./template_lib.py', import.meta.url), 'utf8');
const escaped = source.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
const out = `// Generated from services/runner/template_lib/template_lib.py by \`bun run --filter @teach/core sync-library\`. Do not edit.

/** The template helper library, as the source text that the program of a template starts with. */
export const templateLibrarySource = \`${escaped}\`;
`;
writeFileSync(new URL('../../../packages/core/src/gates/library.ts', import.meta.url), out);
