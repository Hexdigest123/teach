import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claimTactics, refuteTactics, tacticFacts } from './protocol';

// The service decides what a claim may be justified with; this client must say the same.
const compose = readFileSync(
	new URL('../../../services/lean/src/lean_service/compose.py', import.meta.url),
	'utf8'
);

function pythonDict(name: string): Record<string, string> {
	const block = new RegExp(`${name}[^=]*= \\{([^}]*)\\}`, 's').exec(compose)?.[1] ?? '';
	return Object.fromEntries(
		[...block.matchAll(/"(\w+)": "(\w+)"/g)].map((m) => [m[1] as string, m[2] as string])
	);
}

function pythonTuple(name: string): string[] {
	const block = new RegExp(`${name}[^=]*= \\(([^)]*)\\)`, 's').exec(compose)?.[1] ?? '';
	return [...block.matchAll(/"(\w+)"/g)].map((m) => m[1] as string);
}

describe('the claim vocabulary agrees with services/lean', () => {
	it('lists the same tactics with the same facts', () => {
		expect(pythonDict('CLAIM_TACTICS')).toEqual(tacticFacts);
		expect([...claimTactics].sort()).toEqual(Object.keys(pythonDict('CLAIM_TACTICS')).sort());
	});
	it('lists the same refutation tactics', () => {
		expect(pythonTuple('REFUTE_TACTICS')).toEqual([...refuteTactics]);
	});
});
