import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// The rule of the root eslint.config.js: no provider SDK import outside packages/llm.
// The real configuration is used, on snippets that sit at the path of existing files.

const root = fileURLToPath(new URL('../../..', import.meta.url));
const eslint = new ESLint({ cwd: root });

async function flagged(code: string, file: string): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath: `${root}${file}` });
	return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

describe('the provider SDK import rule', () => {
	const sdks = [
		'openai',
		'openai/resources',
		'@anthropic-ai/sdk',
		'@mistralai/mistralai',
		'ai',
		'@ai-sdk/mistral'
	];
	const code = (from: string) => `import * as sdk from '${from}';\nexport const used = sdk;\n`;

	it.each(sdks)('refuses %s in other packages', async (from) => {
		expect(await flagged(code(from), 'packages/mail/src/index.ts')).toContain(
			'no-restricted-imports'
		);
		expect(await flagged(code(from), 'packages/db/src/index.ts')).toContain(
			'no-restricted-imports'
		);
		expect(await flagged(code(from), 'apps/cli/src/main.ts')).toContain('no-restricted-imports');
	});

	it.each(sdks)('allows %s inside packages/llm', async (from) => {
		expect(await flagged(code(from), 'packages/llm/src/gateway.ts')).not.toContain(
			'no-restricted-imports'
		);
	});

	it('does not flag other imports', async () => {
		expect(await flagged(code('zod'), 'packages/mail/src/index.ts')).not.toContain(
			'no-restricted-imports'
		);
	});
});
