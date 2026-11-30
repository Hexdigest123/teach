import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	answerPrimitive,
	answerSchemas,
	createVerifierClient,
	primitives,
	type CheckerSpec,
	type VerifierClient
} from './index';

// Starts the real service (uv, services/verifier) and runs the client against it: one accepted
// and one rejected answer per primitive, the verdict source of each, and a runaway check.

const serviceDir = fileURLToPath(new URL('../../../services/verifier', import.meta.url));
let service: ChildProcess;
let client: VerifierClient;

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
		});
	});
}

beforeAll(async () => {
	const port = await freePort();
	service = spawn('uv', ['run', '--directory', serviceDir, 'python', '-m', 'verifier'], {
		env: {
			...process.env,
			VERIFIER_PORT: String(port),
			VERIFIER_WORKERS: '2',
			VERIFIER_LOG_LEVEL: 'warning'
		},
		stdio: ['ignore', 'inherit', 'inherit']
	});
	client = createVerifierClient({ baseUrl: `http://127.0.0.1:${port}` });
	const deadline = Date.now() + 100_000;
	for (;;) {
		try {
			await client.health();
			return;
		} catch (error) {
			if (service.exitCode !== null)
				throw new Error('The verifier exited while starting', { cause: error });
			if (Date.now() > deadline) throw new Error('The verifier did not start', { cause: error });
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
	}
});

afterAll(async () => {
	service?.kill('SIGTERM');
	await new Promise((resolve) => service?.once('exit', resolve) ?? resolve(null));
});

interface Case {
	spec: CheckerSpec;
	right: unknown;
	wrong: unknown;
	source: 'cas' | 'key' | 'tests';
}

const x = 'x';
const cases: Case[] = [
	{
		spec: { primitive: 'number', expected: ['Rational', 1, 3] },
		right: ['Divide', 2, 6],
		wrong: 0.33,
		source: 'cas'
	},
	{
		spec: { primitive: 'probability', expected: ['Rational', 1, 4] },
		right: 0.25,
		wrong: 1.25,
		source: 'cas'
	},
	{
		spec: { primitive: 'expression', expected: ['Multiply', ['Subtract', x, 1], ['Add', x, 1]] },
		right: ['Subtract', ['Power', x, 2], 1],
		wrong: ['Add', ['Power', x, 2], 1],
		source: 'cas'
	},
	{
		spec: { primitive: 'function', expected: x, domain: { x: [1, 5] } },
		right: ['Sqrt', ['Power', x, 2]],
		wrong: ['Negate', x],
		source: 'cas'
	},
	{
		spec: { primitive: 'number_set', expected: [1, 3] },
		right: [3, 1],
		wrong: [1, 2],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'expression_set',
			expected: [
				['Add', x, 1],
				['Subtract', x, 1]
			]
		},
		right: [
			['Subtract', x, 1],
			['Add', 1, x]
		],
		wrong: [['Add', x, 1]],
		source: 'cas'
	},
	{
		spec: { primitive: 'set_equal', element: 'number', expected: [2, 5] },
		right: [5, 2],
		wrong: [2, 4],
		source: 'cas'
	},
	{
		spec: { primitive: 'interval', expected: [{ lo: 0, hi: 1, hi_closed: false }] },
		right: [{ lo: 0, hi: 1, hi_closed: false }],
		wrong: [{ lo: 0, hi: 1 }],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'matrix',
			expected: [
				[1, 2],
				[3, 4]
			]
		},
		right: [
			[['Divide', 2, 2], 2],
			[3, 4]
		],
		wrong: [
			[1, 2],
			[3, 5]
		],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'span',
			expected: [
				[1, 0, 0],
				[0, 1, 0]
			]
		},
		right: [
			[1, 1, 0],
			[1, -1, 0]
		],
		wrong: [
			[1, 0, 0],
			[0, 0, 1]
		],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'basis',
			target: [
				[1, 0, 0],
				[0, 1, 0],
				[1, 1, 0]
			]
		},
		right: [
			[1, 0, 0],
			[0, 1, 0]
		],
		wrong: [
			[1, 0, 0],
			[0, 1, 0],
			[1, 1, 0]
		],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'eigenpairs',
			matrix: [
				[4, 1],
				[2, 3]
			]
		},
		right: [
			{ value: 5, vectors: [[3, 3]] },
			{ value: 2, vectors: [[1, -2]] }
		],
		wrong: [
			{ value: 5, vectors: [[1, 2]] },
			{ value: 2, vectors: [[1, -2]] }
		],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'factorisation',
			target: [
				[2, 1],
				[1, 2]
			],
			factors: ['invertible', 'diagonal', 'invertible']
		},
		right: [
			[
				[1, 1],
				[1, -1]
			],
			[
				[3, 0],
				[0, 1]
			],
			[
				[
					['Rational', 1, 2],
					['Rational', 1, 2]
				],
				[
					['Rational', 1, 2],
					['Rational', -1, 2]
				]
			]
		],
		wrong: [
			[
				[1, 1],
				[1, -1]
			],
			[
				[3, 1],
				[0, 1]
			],
			[
				[1, 0],
				[0, 1]
			]
		],
		source: 'cas'
	},
	{
		spec: { primitive: 'property', predicate: 'positive_semidefinite' },
		right: [
			[2, -1],
			[-1, 2]
		],
		wrong: [
			[1, 2],
			[2, 1]
		],
		source: 'cas'
	},
	{
		spec: {
			primitive: 'distribution',
			expected: { family: 'normal', params: { mean: 0, variance: 4 } }
		},
		right: { family: 'normal', params: { mu: 0, sd: 2 } },
		wrong: { family: 'normal', params: { mean: 0, sd: 4 } },
		source: 'cas'
	},
	{
		spec: {
			primitive: 'gradient',
			function: ['Add', ['Multiply', ['Power', x, 2], 'y'], ['Sin', 'y']],
			variables: ['x', 'y']
		},
		right: [
			['Multiply', 2, x, 'y'],
			['Add', ['Power', x, 2], ['Cos', 'y']]
		],
		wrong: [
			['Multiply', 2, x, 'y'],
			['Power', x, 2]
		],
		source: 'cas'
	},
	{
		spec: { primitive: 'steps', kind: 'equation', expected: 3 },
		right: [
			['Equal', ['Add', ['Multiply', 2, x], 4], 10],
			['Equal', ['Multiply', 2, x], 6],
			['Equal', x, 3]
		],
		wrong: [
			['Equal', ['Add', ['Multiply', 2, x], 4], 10],
			['Equal', ['Multiply', 2, x], 14],
			['Equal', x, 7]
		],
		source: 'cas'
	},
	{
		spec: { primitive: 'choice', expected: ['a', 'c'] },
		right: ['c', 'a'],
		wrong: ['a'],
		source: 'key'
	},
	{
		spec: { primitive: 'ordering', expected: ['p1', 'p2', 'p3'] },
		right: ['p1', 'p2', 'p3'],
		wrong: ['p2', 'p1', 'p3'],
		source: 'key'
	},
	{
		spec: { primitive: 'gaps', expected: ['injective', ['surjective', 'onto']] },
		right: ['Injective', 'onto'],
		wrong: ['surjective', 'injective'],
		source: 'key'
	},
	{
		spec: { primitive: 'code_io', expected: [3, [1.0, 2.5]] },
		right: [3, [1.0000000001, 2.5]],
		wrong: [4, [1.0, 2.5]],
		source: 'tests'
	}
];

describe('the TypeScript client against the running verifier', () => {
	it('has a case for every primitive', () => {
		const covered = new Set(cases.map((c) => answerPrimitive(c.spec)));
		expect([...covered].toSorted()).toEqual([...primitives].toSorted());
	});

	it('lists the same primitives as the schemas', async () => {
		const listed = Object.keys((await client.primitives()).primitives);
		expect(listed.toSorted()).toEqual([...Object.keys(answerSchemas), 'set_equal'].toSorted());
	});

	it.each(cases.map((c) => [c.spec.primitive, c] as const))(
		'%s accepts a right and rejects a wrong answer',
		async (_name, c) => {
			const right = await client.check(c.spec, c.right);
			expect(right.verdict, JSON.stringify(right)).toBe('correct');
			expect(right.source).toBe(c.source);
			expect(right.score).toBe(1);
			expect(right.engine).toMatch(/^teach-verifier\//);
			const wrong = await client.check(c.spec, c.wrong);
			expect(wrong.verdict, JSON.stringify(wrong)).toBe('incorrect');
			expect(wrong.source).toBe(c.source);
		}
	);

	it('reads an unsupported operator as an unreadable answer, not as a verdict', async () => {
		const result = await client.check({ primitive: 'expression', expected: 'x' }, ['Eval', 'x']);
		expect(result.verdict).toBe('inconclusive');
		expect(result.reason).toBe('invalid_answer');
	});

	it('refuses a specification with a missing key', async () => {
		await expect(
			client.check({ primitive: 'number', expected: undefined } as never, 1)
		).rejects.toThrow();
	});

	it('stops a runaway check and never passes it', async () => {
		const side = 12;
		const hostile = Array.from({ length: side }, (_, i) => [
			'List',
			...Array.from({ length: side }, (_, j) => `a${i}_${j}`)
		]);
		const started = Date.now();
		const result = await client.check({ primitive: 'property', predicate: 'invertible' }, hostile, {
			timeoutMs: 600
		});
		expect(Date.now() - started).toBeLessThan(2000);
		expect(result.verdict).toBe('inconclusive');
		expect(result.reason).toBe('timeout');
		const after = await client.check({ primitive: 'number', expected: 1 }, 1);
		expect(after.verdict).toBe('correct');
	});
});
