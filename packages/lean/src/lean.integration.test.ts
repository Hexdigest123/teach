import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkProof } from './attempt';
import { authorStatement } from './authoring';
import { createLeanClient, LeanRefusedError, type LeanClient } from './client';
import { scriptedAuthoring, scriptedModels } from './testing';

// The integration test of M8 part B: the Python service (services/lean) and this client, with
// the protocol on top. By default the service runs with the FAKE kernel, which decides by
// markers and not by Lean, so that the test runs anywhere. With LEAN_INTEGRATION_KERNEL=lean
// (and LEAN_BIN naming the pinned `lean`) it runs against the real toolchain and Mathlib, with
// bubblewrap as the isolation; that is what the owner's checkout should do once.

const root = path.resolve(import.meta.dirname, '../../..');
const real = process.env.LEAN_INTEGRATION_KERNEL === 'lean';
let service: ChildProcess;
let lean: LeanClient;

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(() =>
				address && typeof address === 'object'
					? resolve(address.port)
					: reject(new Error('no port'))
			);
		});
	});
}

beforeAll(async () => {
	const port = await freePort();
	service = spawn('uv', ['run', '--project', 'services/lean', 'python', '-m', 'lean_service'], {
		cwd: root,
		env: {
			...process.env,
			REQUIRE_SANDBOX: 'false',
			LEAN_HOST: '127.0.0.1',
			LEAN_PORT: String(port),
			LEAN_KERNEL: real ? 'lean' : 'fake'
		},
		stdio: ['ignore', 'ignore', 'inherit']
	});
	lean = createLeanClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 120_000 });
	const deadline = Date.now() + 110_000;
	for (;;) {
		try {
			await lean.health();
			return;
		} catch {
			if (service.exitCode !== null) throw new Error('The Lean service exited while starting');
			if (Date.now() > deadline) throw new Error('The Lean service did not start');
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
	}
}, 120_000);

afterAll(async () => {
	service.kill('SIGTERM');
	if (service.exitCode === null) await new Promise((resolve) => service.once('exit', resolve));
});

const statement = {
	imports: ['Mathlib.Tactic.Linarith'],
	opens: [],
	source: 'theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3'
};

// What each kernel needs to see: real Lean needs true and false statements; the fake one needs its markers.
const claims = real
	? { first: '2 * x = 6', second: 'x = 3', falseOne: 'x = 4' }
	: { first: '2 * x = 6', second: 'x = 3', falseOne: 'false_claim x' };

describe('service and client together', () => {
	it('reports its kernel and its versions', async () => {
		const health = await lean.health();
		expect(health.kernel).toBe(real ? 'lean' : 'fake');
		const version = await lean.version();
		expect(version.kernel).toBe(health.kernel);
		if (real) expect(version.lean).toMatch(/^4\./);
	});

	it('elaborates a statement and accepts a proof of it with the classical axioms only', async () => {
		expect((await lean.elaborate(statement)).ok).toBe(true);
		const proved = await lean.prove(statement, 'omega');
		expect(proved).toMatchObject({ accepted: true, reason: 'ok' });
		expect(
			proved.axioms.every((a) => ['propext', 'Classical.choice', 'Quot.sound'].includes(a))
		).toBe(true);
	});

	it('refuses hostile proofs before they reach Lean: sorry, axioms, redefinitions, output', async () => {
		for (const proof of [
			'sorry',
			'axiom evil : False\nexact evil.elim',
			'def Nat.add (a b : Nat) : Nat := 0\nrfl',
			'#eval IO.println 1',
			'native_decide',
			'exact Lean.ofReduceBool _ _ rfl',
			'omega -- comment'
		]) {
			await expect(lean.prove(statement, proof), proof).rejects.toBeInstanceOf(LeanRefusedError);
		}
		await expect(
			lean.elaborate({ ...statement, source: 'theorem t : 1 = 1 := rfl' })
		).rejects.toBeInstanceOf(LeanRefusedError);
		await expect(lean.elaborate({ ...statement, imports: ['Lean'] })).rejects.toBeInstanceOf(
			LeanRefusedError
		);
	});

	it('does not accept a proof that Lean rejects', async () => {
		const result = await lean.prove(statement, real ? 'simp' : 'exact bad_name');
		expect(result.accepted).toBe(false);
	});

	it('returns one result per claim, refutes a false one and assembles a true proof', async () => {
		const steps = [
			{ claim: claims.first, tactic: 'omega' as const, facts: [] },
			{ claim: claims.falseOne, tactic: 'omega' as const, facts: [] },
			{ claim: claims.second, tactic: null, facts: [] }
		];
		const run = await lean.claims(statement, steps);
		expect(run.steps.map((s) => s.status)).toEqual(['closed', 'failed', 'gap']);
		const refuted = await lean.claims(statement, steps.slice(1, 2), { refute: 'omega' });
		expect(refuted.steps[0]?.status).toBe('refuted');
		const assembled = await lean.assemble(statement, [
			steps[0]!,
			{ ...steps[0]!, claim: claims.second }
		]);
		expect(assembled.accepted).toBe(true);
	});

	it('runs the whole attempt protocol against the service: a correct proof, a false step, a gap', async () => {
		const answer = 'Aus h folgt 2x=6. Also x=3.';
		const quotes = ['Aus h folgt 2x=6.', 'Also x=3.'];
		const claimOf = (index: number, falseSecond: boolean) =>
			index === 1 ? claims.first : falseSecond ? claims.falseOne : claims.second;
		const run = (falseSecond: boolean, gapSecond = false) =>
			checkProof(
				{
					lean,
					models: scriptedModels({
						quotes,
						translate: (index) => ({
							claim: claimOf(index, falseSecond),
							...(gapSecond && index === 2 ? { tactic: null, gapReason: 'missing_lemma' } : {})
						})
					})
				},
				{ statement, answer }
			);
		expect(await run(false)).toMatchObject({
			outcome: 'correct',
			engine: { kernel: real ? 'lean' : 'fake' }
		});
		expect(await run(true)).toMatchObject({ outcome: 'incorrect', firstErrorStep: 2 });
		expect(await run(false, true)).toMatchObject({ outcome: 'partial' });
	});

	it('authors a statement: it elaborates, has a proof, and is waiting for a person', async () => {
		const result = await authorStatement(
			{ lean, models: scriptedAuthoring({ formaliseStatement: () => Promise.resolve(statement) }) },
			{ statementMd: 'Wenn 2x+1=7, dann x=3.', referenceProofMd: null }
		);
		expect(result).toMatchObject({ status: 'verified', referenceProof: 'omega' });
		expect(result.checks).toMatchObject({ elaborates: true, proved: true });
	});
});
