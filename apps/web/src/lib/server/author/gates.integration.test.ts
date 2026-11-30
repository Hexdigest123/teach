/**
 * The authoring of a template end to end: forms through the route handlers, the query layer
 * and the gates against the real verifier and the real runner. Both services are started here
 * on free ports (`python -m verifier`, and `python -m runner` with REQUIRE_SANDBOX=false, which
 * is bubblewrap). Skipped where uv or bubblewrap is missing. OPEN: not run under gVisor.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import type { ValidationReport } from '@teach/core';
import { createCourseWithOwner, createSkill, findItemTemplate, schema, type Db } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '../auth/types.ts';
import { memberRole, type AuthorDeps, type AuthorEvent } from './access.ts';
import { connectGateServices } from './ports.ts';
import {
	loadTemplate,
	reviewTemplateAction,
	runGatesAction,
	saveTemplateAction
} from './templates.ts';

const root = resolve(import.meta.dirname, '../../../../../..');
const available =
	spawnSync('uv', ['--version']).status === 0 && spawnSync('bwrap', ['--version']).status === 0;

function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const probe = createServer();
		probe.once('error', fail);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			probe.close(() => done(port));
		});
	});
}

async function waitFor(url: string, service: ChildProcess, log: () => string): Promise<void> {
	const deadline = Date.now() + 60_000;
	while (Date.now() < deadline) {
		if (service.exitCode !== null) throw new Error(`service exited early:\n${log()}`);
		try {
			if ((await fetch(url, { signal: AbortSignal.timeout(1_000) })).ok) return;
		} catch {
			// Not up yet.
		}
		await new Promise((done) => setTimeout(done, 250));
	}
	throw new Error(`service did not come up:\n${log()}`);
}

const env = (extra: Record<string, string>) => ({
	PATH: process.env['PATH'],
	HOME: process.env['HOME'],
	...extra
});

describe.skipIf(!available)('authoring against the real verifier and runner', () => {
	const services: ChildProcess[] = [];
	let database: TestDatabase;
	let db: Db;
	let deps: AuthorDeps;
	let owner: SessionUser;
	let courseId: string;
	let skillId: string;

	beforeAll(async () => {
		const [verifierPort, runnerPort] = [await freePort(), await freePort()];
		let verifierLog = '';
		let runnerLog = '';
		const verifier = spawn(
			'uv',
			['run', '--directory', resolve(root, 'services/verifier'), 'python', '-m', 'verifier'],
			{
				env: env({ VERIFIER_HOST: '127.0.0.1', VERIFIER_PORT: String(verifierPort) }),
				stdio: ['ignore', 'ignore', 'pipe']
			}
		);
		verifier.stderr.on('data', (chunk: Buffer) => (verifierLog += chunk.toString()));
		const runner = spawn(
			'uv',
			['run', '--project', resolve(root, 'services/runner'), 'python', '-m', 'runner'],
			{
				env: env({
					REQUIRE_SANDBOX: 'false',
					RUNNER_HOST: '127.0.0.1',
					RUNNER_PORT: String(runnerPort)
				}),
				stdio: ['ignore', 'ignore', 'pipe']
			}
		);
		runner.stderr.on('data', (chunk: Buffer) => (runnerLog += chunk.toString()));
		services.push(verifier, runner);
		await Promise.all([
			waitFor(`http://127.0.0.1:${verifierPort}/health`, verifier, () => verifierLog),
			waitFor(`http://127.0.0.1:${runnerPort}/health`, runner, () => runnerLog)
		]);

		database = await createTestDatabase();
		db = database.db;
		const [row] = await db
			.insert(schema.user)
			.values({ name: 'Author', email: 'author@example.org' })
			.returning();
		owner = {
			id: row.id,
			email: 'author@example.org',
			name: 'Author',
			role: 'member',
			locale: 'de',
			timeZone: 'Europe/Berlin'
		};
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Linear algebra' });
		courseId = course.id;
		skillId = (await createSkill(db, { courseId, slug: 'eigenvalues', name: 'Eigenvalues' })).id;
		const ports = await connectGateServices({
			verifierUrl: `http://127.0.0.1:${verifierPort}`,
			runnerUrl: `http://127.0.0.1:${runnerPort}`
		});
		deps = {
			db,
			roleOf: memberRole(db),
			gatePorts: () => Promise.resolve(ports),
			actorOf: () => ({ id: owner.id })
		};
	}, 120_000);

	afterAll(async () => {
		for (const service of services) service.kill('SIGKILL');
		await database?.drop();
	});

	const event = (fields: Record<string, string>): AuthorEvent => {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.append(name, value);
		return {
			locals: { theme: 'system', user: owner, session: null },
			url: new URL(`http://localhost/courses/${courseId}/author/templates`),
			request: new Request(`http://localhost/courses/${courseId}/author/templates`, {
				method: 'POST',
				body
			}),
			isDataRequest: false,
			getClientAddress: () => '127.0.0.1'
		};
	};

	const lines = (...text: string[]) => text.join('\n') + '\n';

	/** The fields of the form for a template of eigenvalues of a diagonal matrix. */
	const fields = (overrides: Record<string, string> = {}): Record<string, string> => ({
		answerType: 'set',
		purpose: 'check',
		targetLevel: 'apply',
		expectedSeconds: '240',
		promptTemplateMd: 'Bestimmen Sie alle Eigenwerte der Matrix A = {{A}}.',
		paramName_0: 'A',
		paramType_0: 'matrix',
		generatorCode: lines(
			'def generate(rng):',
			'    l1, l2 = rng.sample(range(-4, 6), 2)',
			'    return {"A": diag(l1, l2) + Matrix([[0, 1], [0, 0]]) * rng.randint(0, 3)}'
		),
		solverCode: lines('def solve(p):', '    return {"answer": set(p["A"].eigenvals().keys())}'),
		checkerPrimitive: 'number_set',
		checkerOptions: '',
		distractorMisconception_0: 'Eigenwerte sind die Diagonaleinträge plus eins',
		distractorSolver_0: lines(
			'def solve(p):',
			'    return {"answer": {p["A"][0, 0] + 1, p["A"][1, 1] + 1}}'
		),
		primarySkill: skillId,
		...overrides
	});

	/** Authors a template through the handler of the form and runs the gates through the handler. */
	async function author(overrides: Record<string, string> = {}) {
		let id = '';
		try {
			await saveTemplateAction(deps, event(fields(overrides)), courseId, null);
		} catch (error) {
			if (!isRedirect(error)) throw error;
			id = error.location.split('/').at(-1)!;
		}
		expect(id).toMatch(/^[0-9a-f-]{36}$/);
		const run = await runGatesAction(deps, event({}), courseId, id);
		const page = await loadTemplate(deps, event({}), courseId, id);
		const report = page.report as ValidationReport;
		const gate = (name: string) => report.gates.find((g) => g.id === name)!;
		return { id, run, page, report, gate, row: () => findItemTemplate(db, id) };
	}

	it('validates a good template and lets it be approved', async () => {
		const t = await author();
		expect(t.run).toMatchObject({ done: true, overall: 'passed' });
		expect(t.report.gates.map((g) => `${g.id}:${g.status}`)).toEqual([
			'G1:passed',
			'G2:passed',
			'G3:skipped',
			'G4:passed',
			'G5:passed',
			'G6:skipped',
			'G7:passed',
			'G8:passed'
		]);
		expect(t.gate('G2').stats).toMatchObject({ sets: 20, ran: 20 });
		// The checker took the solver's answer in other forms, and refused the wrong ones.
		expect(t.gate('G4').stats['forms_tried']).toBeGreaterThanOrEqual(15);
		expect(t.gate('G5').stats['answers_tried']).toBeGreaterThanOrEqual(30);
		expect(t.report.engine).toMatch(/teach-verifier/);
		expect(t.page.variants).toHaveLength(3);
		expect(t.page.variants[0].prompt).toMatch(/^Bestimmen Sie alle Eigenwerte der Matrix A = \[\[/);

		expect((await t.row())!.status).toBe('validated');
		expect(await reviewTemplateAction(deps, event({}), courseId, t.id, 'approve')).toMatchObject({
			done: true
		});
		expect((await t.row())!.status).toBe('approved');
	});

	describe('a solver that is wrong', () => {
		it('is caught by G1 when it does not define solve()', async () => {
			const t = await author({ solverCode: lines('def solved(p):', '    return {"answer": []}') });
			expect(t.report.overall).toBe('failed');
			expect(t.gate('G1')).toMatchObject({ status: 'failed' });
			expect(t.gate('G1').failures.map((f) => f.code)).toContain('solver_entry');
			// A schema that fails stops every gate after it.
			expect(t.report.gates.slice(1).map((g) => g.status)).toEqual([
				'skipped',
				'skipped',
				'skipped',
				'skipped',
				'skipped',
				'skipped',
				'skipped'
			]);
			expect((await t.row())!.status).toBe('rejected');
		});

		it('is caught by G2 when it raises on some parameter set', async () => {
			const t = await author({
				solverCode: lines('def solve(p):', '    return {"answer": {1 // int(p["A"][0, 0] + 1)}}')
			});
			expect(t.gate('G1').status).toBe('passed');
			expect(t.gate('G2').status).toBe('failed');
			const failure = t.gate('G2').failures.find((f) => f.code === 'run_error');
			expect(failure).toBeDefined();
			expect(JSON.stringify(failure!.evidence)).toMatch(/ZeroDivisionError/);
			expect(failure!.seed).toBeTypeOf('number');
			expect(t.gate('G4').status).toBe('skipped');
			expect((await t.row())!.status).toBe('rejected');
		});

		it('is caught by G2 when it does not give the same answer for the same seed', async () => {
			const t = await author({
				solverCode: lines(
					'import random as _r',
					'def solve(p):',
					'    return {"answer": set(p["A"].eigenvals().keys()) | {_r.randint(0, 10 ** 9)}}'
				)
			});
			expect(t.gate('G2').status).toBe('failed');
			expect(t.gate('G2').failures.map((f) => f.code)).toContain('not_deterministic');
		});

		it('is caught by G2 when its answer is not of the shape of the checker', async () => {
			const t = await author({
				solverCode: lines('def solve(p):', '    return {"answer": "five"}')
			});
			expect(t.gate('G2').failures.map((f) => f.code)).toContain('answer_shape');
		});

		it('is caught by G2 when a wrong-answer example does not run', async () => {
			const t = await author({
				distractorSolver_0: lines('def solve(p):', '    return {"answer": undefined_name}')
			});
			expect(t.gate('G2').failures.map((f) => f.code)).toContain('distractor_error');
		});

		it('is caught by G2 when its code is not Python', async () => {
			const t = await author({ solverCode: 'def solve(p:\n    return 1\n' });
			expect(t.gate('G2').status).toBe('failed');
			expect(JSON.stringify(t.gate('G2').failures[0].evidence)).toMatch(/SyntaxError/);
		});

		it('is caught by G4 when the checker tests the property and the answer does not have it', async () => {
			const spec = { checkerPrimitive: 'eigenpairs', answerType: 'matrix' };
			const eigenpairs = (shift: number) =>
				lines(
					'def solve(p):',
					'    out = []',
					'    for value, multiplicity, vectors in p["A"].eigenvects():',
					`        out.append({"value": value + ${shift}, "vectors": list(vectors)})`,
					'    return {"answer": out}'
				);
			const options = JSON.stringify({ matrix: { $param: 'A' } });
			const right = await author({
				...spec,
				checkerOptions: options,
				solverCode: eigenpairs(0),
				distractorMisconception_0: '',
				distractorSolver_0: ''
			});
			expect(right.report.overall).toBe('passed');

			const wrong = await author({
				...spec,
				checkerOptions: options,
				solverCode: eigenpairs(1),
				distractorMisconception_0: '',
				distractorSolver_0: ''
			});
			expect(wrong.gate('G2').status).toBe('passed');
			expect(wrong.gate('G4').status).toBe('failed');
			const rejected = wrong.gate('G4').failures[0];
			expect(rejected.code).toBe('solver_answer_rejected');
			expect(rejected.counterexample).toMatchObject({ label: 'as_computed', verdict: 'incorrect' });
			expect((await wrong.row())!.status).toBe('rejected');
			expect(
				await reviewTemplateAction(deps, event({}), courseId, wrong.id, 'approve')
			).toMatchObject({ status: 409 });
		});
	});

	it('is caught by G5 when the checker accepts a changed answer', async () => {
		const t = await author({
			answerType: 'math',
			checkerPrimitive: 'number',
			checkerOptions: JSON.stringify({ tolerance: { abs: 1000 } }),
			promptTemplateMd: 'Wie groß ist die Spur von A = {{A}}?',
			solverCode: lines('def solve(p):', '    return {"answer": p["A"].trace()}'),
			distractorMisconception_0: '',
			distractorSolver_0: ''
		});
		expect(t.gate('G2').status).toBe('passed');
		expect(t.gate('G4').status).toBe('passed');
		expect(t.gate('G5').status).toBe('failed');
		expect(t.gate('G5').failures[0]).toMatchObject({
			code: 'perturbation_accepted',
			counterexample: { verdict: 'correct' }
		});
	});

	it('reports an error, and leaves the status, when the runner is not there', async () => {
		const down: AuthorDeps = {
			...deps,
			gatePorts: () =>
				connectGateServices({
					verifierUrl: 'http://127.0.0.1:9',
					runnerUrl: 'http://127.0.0.1:9'
				})
		};
		let id = '';
		try {
			await saveTemplateAction(down, event(fields()), courseId, null);
		} catch (error) {
			if (!isRedirect(error)) throw error;
			id = error.location.split('/').at(-1)!;
		}
		expect(await runGatesAction(down, event({}), courseId, id)).toMatchObject({
			done: true,
			overall: 'error'
		});
		expect((await findItemTemplate(db, id))!.status).toBe('draft');
	});

	it('does not let anybody but a member in', async () => {
		const stranger = { ...owner, id: '019aaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa' };
		const e = { ...event({}), locals: { theme: 'system' as const, user: stranger, session: null } };
		try {
			await runGatesAction(deps, e, courseId, '019aaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaab');
			expect.unreachable();
		} catch (error) {
			expect(isHttpError(error) && error.status).toBe(404);
		}
	});
});
