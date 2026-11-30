import { isHttpError, isRedirect } from '@sveltejs/kit';
import type { CaseOutput, CheckOutcome, GatePorts, Json } from '@teach/core';
import {
	createItemTemplate,
	createCourse,
	createSkill,
	findItemTemplate,
	listItemTemplates,
	schema,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '../auth/types.ts';
import type { AuthorDeps, AuthorEvent } from './access.ts';
import { loadItemForm, loadItems, reviewItemAction, saveItemAction } from './items.ts';
import { loadSkillForm, loadSkills, saveSkillAction } from './skills.ts';
import {
	loadTemplate,
	loadTemplateForm,
	loadTemplates,
	reviewTemplateAction,
	runGatesAction,
	saveTemplateAction
} from './templates.ts';

/** Gate ports whose runner always computes the set {1, 2} and whose verifier compares sets. */
function fakePorts(overrides: { reject?: boolean } = {}): GatePorts {
	const output: CaseOutput = { params: { n: 1 }, answer: [1, 2], distractors: [] };
	return {
		schemas: {
			parseChecker: (spec) =>
				(spec as { primitive?: string }).primitive === 'number_set' ||
				(spec as { primitive?: string }).primitive === 'number'
					? { ok: true }
					: { ok: false, issues: ['unknown'] },
			answerPrimitive: (spec) => spec.primitive ?? 'number',
			parseAnswer: () => ({ ok: true })
		},
		verifier: {
			check(spec, answer): Promise<CheckOutcome> {
				const same =
					!overrides.reject &&
					JSON.stringify(sorted(answer)) === JSON.stringify(sorted(spec['expected'] as Json));
				return Promise.resolve({
					verdict: same ? 'correct' : 'incorrect',
					reason: null,
					message: null
				});
			}
		},
		runner: {
			runCases: (_code, _entry, seeds) =>
				Promise.resolve({
					status: 'ok',
					results: seeds.map(() => ({
						ok: true as const,
						value: JSON.stringify(output),
						stdout: ''
					})),
					isolation: 'fake'
				})
		}
	};
}
/** A number, or a sum, product or quotient of numbers, as the sets of the gates write them. */
function evaluate(node: Json): Json {
	if (!Array.isArray(node)) return node;
	const [head, ...rest] = node;
	if (head === 'Add' || head === 'Subtract' || head === 'Multiply' || head === 'Divide') {
		const [x, y] = rest.map((entry) => evaluate(entry) as number);
		return head === 'Add'
			? x + y
			: head === 'Subtract'
				? x - y
				: head === 'Multiply'
					? x * y
					: x / y;
	}
	return node.map(evaluate);
}
const sorted = (value: Json): Json => {
	const plain = evaluate(value);
	return Array.isArray(plain) && plain.every((entry) => typeof entry === 'number')
		? [...plain].sort((a, b) => a - b)
		: plain;
};

const sessionUser = (id: string, name: string): SessionUser => ({
	id,
	email: `${name}@example.org`,
	name,
	role: 'member',
	locale: 'de',
	timeZone: 'Europe/Berlin'
});

const templateFields = {
	answerType: 'set',
	purpose: 'check',
	targetLevel: 'apply',
	expectedSeconds: '120',
	promptTemplateMd: 'Find the roots for n = {{n}}.',
	paramName_0: 'n',
	paramType_0: 'integer',
	generatorCode: 'def generate(rng):\n    return {"n": 1}\n',
	solverCode: 'def solve(p):\n    return {"answer": [1, 2]}\n',
	checkerPrimitive: 'number_set',
	checkerOptions: ''
};

describe('the authoring of a course', () => {
	let database: TestDatabase;
	let db: Db;
	let courseId: string;
	let otherCourseId: string;
	let skillId: string;
	let owner: SessionUser;
	let editor: SessionUser;
	let learner: SessionUser;
	let stranger: SessionUser;
	let deps: AuthorDeps;
	let templateId: string;
	let otherTemplateId: string;
	let scratchId: string;
	let counter = 0;

	const person = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name}${++counter}@example.org` })
			.returning();
		return sessionUser(row.id, name);
	};

	const event = (
		user: SessionUser | null,
		fields?: Record<string, string | string[]>,
		search = ''
	): AuthorEvent => {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields ?? {}))
			for (const entry of Array.isArray(value) ? value : [value]) body.append(name, entry);
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL(`http://localhost/courses/${courseId}/author${search}`),
			request: new Request(`http://localhost/courses/${courseId}/author${search}`, {
				method: fields === undefined ? 'GET' : 'POST',
				body: fields === undefined ? undefined : body
			}),
			isDataRequest: false,
			getClientAddress: () => '127.0.0.1'
		};
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await person('owner');
		editor = await person('editor');
		learner = await person('learner');
		stranger = await person('stranger');
		const roles = new Map<string, string>();
		const course = await createCourse(db, { ownerId: owner.id, title: 'Linear algebra' });
		const other = await createCourse(db, { ownerId: stranger.id, title: 'Other' });
		courseId = course.id;
		otherCourseId = other.id;
		roles.set(`${courseId}:${owner.id}`, 'owner');
		roles.set(`${courseId}:${editor.id}`, 'editor');
		roles.set(`${courseId}:${learner.id}`, 'learner');
		roles.set(`${otherCourseId}:${stranger.id}`, 'owner');
		deps = {
			db,
			roleOf: (course, user) => Promise.resolve(roles.get(`${course}:${user}`)),
			gatePorts: () => Promise.resolve(fakePorts()),
			actorOf: (e) => ({ id: e.locals.user?.id ?? null })
		};
		const skill = await createSkill(db, { courseId, slug: 'roots', name: 'Roots' });
		skillId = skill.id;
		const base = {
			answerType: 'set' as const,
			promptTemplateMd: 'Find the roots for n = {{n}}.',
			paramSchema: { schema_version: 1, params: { n: { type: 'integer' } } },
			generatorCode: 'def generate(rng): return {"n": 1}',
			solverCode: 'def solve(p): return {"answer": [1, 2]}',
			checkerSpec: { schema_version: 1, primitive: 'number_set' }
		};
		templateId = (await createItemTemplate(db, { courseId, ...base })).id;
		otherTemplateId = (await createItemTemplate(db, { courseId: otherCourseId, ...base })).id;
		// The guard tests act on this one: they approve, reject and retire it.
		scratchId = (await createItemTemplate(db, { courseId, ...base })).id;
	});
	afterAll(() => database.drop());

	type Call = (user: SessionUser | null) => Promise<unknown>;
	const calls = (): [string, Call][] => {
		return [
			['skills list', (u) => loadSkills(deps, event(u), courseId)],
			['skill form (new)', (u) => loadSkillForm(deps, event(u), courseId, null)],
			['skill form (edit)', (u) => loadSkillForm(deps, event(u), courseId, skillId)],
			['skill save (new)', (u) => saveSkillAction(deps, event(u, {}), courseId, null)],
			['skill save (edit)', (u) => saveSkillAction(deps, event(u, {}), courseId, skillId)],
			['templates list', (u) => loadTemplates(deps, event(u), courseId)],
			['template form (new)', (u) => loadTemplateForm(deps, event(u), courseId, null)],
			['template form (edit)', (u) => loadTemplateForm(deps, event(u), courseId, scratchId)],
			['template save (new)', (u) => saveTemplateAction(deps, event(u, {}), courseId, null)],
			['template save (edit)', (u) => saveTemplateAction(deps, event(u, {}), courseId, scratchId)],
			['template page', (u) => loadTemplate(deps, event(u), courseId, scratchId)],
			['template gates', (u) => runGatesAction(deps, event(u, {}), courseId, scratchId)],
			[
				'template approve',
				(u) => reviewTemplateAction(deps, event(u, {}), courseId, scratchId, 'approve')
			],
			[
				'template reject',
				(u) => reviewTemplateAction(deps, event(u, {}), courseId, scratchId, 'reject')
			],
			[
				'template retire',
				(u) => reviewTemplateAction(deps, event(u, {}), courseId, scratchId, 'retire')
			],
			['items list', (u) => loadItems(deps, event(u), courseId)],
			['item form (new)', (u) => loadItemForm(deps, event(u), courseId, null)],
			['item save (new)', (u) => saveItemAction(deps, event(u, {}), courseId, null)],
			[
				'item activate',
				(u) => reviewItemAction(deps, event(u, {}), courseId, scratchId, 'activate')
			],
			['item retire', (u) => reviewItemAction(deps, event(u, {}), courseId, scratchId, 'retire')]
		];
	};

	async function outcome(call: () => Promise<unknown>): Promise<string> {
		try {
			await call();
			return 'ok';
		} catch (error) {
			if (isRedirect(error)) return `redirect ${error.status} ${error.location}`;
			if (isHttpError(error)) return `http ${error.status}`;
			throw error;
		}
	}

	describe('who may open it', () => {
		it('sends a person who is not signed in to sign in, on every route', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(null)), name).toMatch(/^redirect 303 \/sign-in/);
			}
		});

		it('refuses a member who only learns, on every route', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(learner)), name).toBe('http 403');
			}
		});

		it('answers a person of another course as if the course did not exist, on every route', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(stranger)), name).toBe('http 404');
			}
		});

		it('lets the editor and the owner past the guard on every route', async () => {
			for (const user of [editor, owner]) {
				for (const [name, call] of calls()) {
					const result = await outcome(() => call(user));
					// Past the guard: a page, an action's answer, or the 404 of an item that does not exist.
					expect(result, name).not.toMatch(/^http 40[13]/);
					expect(result, name).not.toMatch(/sign-in/);
				}
			}
		});

		it('answers a request for JSON with a 401 and not with a redirect', async () => {
			const e = event(null);
			const json = new Request(e.request.url, { headers: { accept: 'application/json' } });
			expect(await outcome(() => loadSkills(deps, { ...e, request: json }, courseId))).toBe(
				'http 401'
			);
		});

		it('does not find a course that is not an id, or does not exist', async () => {
			expect(await outcome(() => loadSkills(deps, event(owner), 'nonsense'))).toBe('http 404');
			expect(
				await outcome(() => loadSkills(deps, event(owner), '019aaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa'))
			).toBe('http 404');
		});

		it('does not show a template of another course through this one', async () => {
			expect(await outcome(() => loadTemplate(deps, event(owner), courseId, otherTemplateId))).toBe(
				'http 404'
			);
			expect(
				await outcome(() => runGatesAction(deps, event(owner, {}), courseId, otherTemplateId))
			).toBe('http 404');
			expect(
				await outcome(() =>
					reviewTemplateAction(deps, event(owner, {}), courseId, otherTemplateId, 'approve')
				)
			).toBe('http 404');
			expect((await findItemTemplate(db, otherTemplateId))!.status).toBe('draft');
		});

		it('does not touch the database before it knows who is asking', async () => {
			const guarded = {
				...deps,
				db: new Proxy(
					{},
					{
						get: () => {
							throw new Error('database used');
						}
					}
				) as Db
			};
			expect(await outcome(() => loadTemplates(guarded, event(null), courseId))).toMatch(
				/^redirect/
			);
		});
	});

	describe('skills', () => {
		it('creates a skill, lists it, and refuses a slug that is taken', async () => {
			const fields = { name: 'Eigenvalues', examWeight: '25', kind: 'procedural', status: 'draft' };
			expect(await outcome(() => saveSkillAction(deps, event(owner, fields), courseId, null))).toBe(
				`redirect 303 /courses/${courseId}/author/skills`
			);
			const list = await loadSkills(deps, event(owner), courseId);
			expect(list.skills.map((s) => s.slug)).toEqual(['eigenvalues', 'roots']);
			expect(list.skills.find((s) => s.slug === 'eigenvalues')!.examWeight).toBe(0.25);

			const again = await saveSkillAction(deps, event(editor, fields), courseId, null);
			expect(again).toMatchObject({ status: 409, data: { refusal: 'slug_taken' } });
		});

		it('says which field is wrong and keeps what was typed', async () => {
			const result = await saveSkillAction(
				deps,
				event(owner, { name: '', slug: 'Not A Slug', examWeight: '120' }),
				courseId,
				null
			);
			expect(result).toMatchObject({
				status: 400,
				data: {
					problems: { name: 'required', slug: 'invalid_name', examWeight: 'invalid_number' },
					values: { slug: 'Not A Slug' }
				}
			});
		});
	});

	describe('a template, its gates and its approval', () => {
		it('is saved as a draft, with its skills and parts', async () => {
			const result = await outcome(() =>
				saveTemplateAction(
					deps,
					event(editor, {
						...templateFields,
						primarySkill: skillId,
						distractorMisconception_0: 'sign',
						distractorSolver_0: 'def solve(p):\n    return {"answer": [-1]}\n',
						hint_1: 'Look at the discriminant.',
						solutionMd: 'The roots are 1 and 2.'
					}),
					courseId,
					null
				)
			);
			expect(result).toMatch(
				new RegExp(`^redirect 303 /courses/${courseId}/author/templates/[0-9a-f-]{36}$`)
			);
			const id = result.split('/').at(-1)!;
			const row = (await findItemTemplate(db, id))!;
			expect(row).toMatchObject({ status: 'draft', createdBy: 'user', answerType: 'set' });
			expect(row.paramSchema).toEqual({ schema_version: 1, params: { n: { type: 'integer' } } });
			expect(row.distractors).toMatchObject({ items: [{ misconception: 'sign' }] });
			expect(row.hints).toMatchObject({
				rungs: ['Look at the discriminant.'],
				solution_md: 'The roots are 1 and 2.'
			});
			expect(row.checkerSpec).toEqual({ schema_version: 1, primitive: 'number_set' });
			const page = await loadTemplate(deps, event(editor), courseId, id);
			expect(page.skills).toEqual([{ name: 'Roots', role: 'primary' }]);
			expect(page.report).toBeNull();
		});

		it('shows what is wrong with a form without saving anything', async () => {
			const before = (await listItemTemplates(db, courseId)).length;
			const result = await saveTemplateAction(
				deps,
				event(editor, {
					...templateFields,
					promptTemplateMd: '',
					paramName_1: '1bad',
					paramType_1: 'integer',
					checkerOptions: '{broken',
					distractorMisconception_0: 'x'
				}),
				courseId,
				null
			);
			expect(result).toMatchObject({
				status: 400,
				data: {
					problems: {
						promptTemplateMd: 'required',
						paramName_1: 'invalid_name',
						checkerOptions: 'invalid_json',
						distractorSolver_0: 'required'
					}
				}
			});
			expect((await listItemTemplates(db, courseId)).length).toBe(before);
		});

		it('cannot be approved before the gates passed', async () => {
			const refusal = await reviewTemplateAction(
				deps,
				event(owner, {}),
				courseId,
				templateId,
				'approve'
			);
			expect(refusal).toMatchObject({ status: 409, data: { refusal: 'not_validated' } });
			expect((await findItemTemplate(db, templateId))!.status).toBe('draft');
		});

		it('is validated by a run that passes, and then approved', async () => {
			const run = await runGatesAction(deps, event(editor, {}), courseId, templateId);
			expect(run).toMatchObject({ done: true, overall: 'passed' });
			const row = (await findItemTemplate(db, templateId))!;
			expect(row.status).toBe('validated');
			const page = await loadTemplate(deps, event(editor), courseId, templateId);
			expect(page.report!.gates.map((g) => `${g.id}:${g.status}`)).toEqual([
				'G1:passed',
				'G2:passed',
				'G4:passed',
				'G5:passed'
			]);
			expect(page.variants).toHaveLength(3);
			expect(page.variants[0]).toMatchObject({
				prompt: 'Find the roots for n = 1.',
				answer: [1, 2]
			});

			expect(
				await reviewTemplateAction(deps, event(owner, {}), courseId, templateId, 'approve')
			).toMatchObject({
				done: true,
				action: 'approve'
			});
			expect((await findItemTemplate(db, templateId))!.status).toBe('approved');
			expect(
				await reviewTemplateAction(deps, event(owner, {}), courseId, templateId, 'approve')
			).toMatchObject({
				status: 409
			});
		});

		it('is a draft again, without its report, once it is edited', async () => {
			await saveTemplateAction(
				deps,
				event(editor, { ...templateFields, promptTemplateMd: 'A new text for n = {{n}}.' }),
				courseId,
				templateId
			).catch(() => undefined);
			const row = (await findItemTemplate(db, templateId))!;
			expect(row).toMatchObject({ status: 'draft', validationReport: null });
			expect(
				await reviewTemplateAction(deps, event(owner, {}), courseId, templateId, 'approve')
			).toMatchObject({
				status: 409
			});
		});

		it('is rejected by a run that fails, and the report says where', async () => {
			const failing: AuthorDeps = {
				...deps,
				gatePorts: () => Promise.resolve(fakePorts({ reject: true }))
			};
			expect(await runGatesAction(failing, event(owner, {}), courseId, templateId)).toMatchObject({
				overall: 'failed'
			});
			const row = (await findItemTemplate(db, templateId))!;
			expect(row.status).toBe('rejected');
			const g4 = (
				row.validationReport as unknown as {
					gates: { id: string; status: string; failures: { code: string }[] }[];
				}
			).gates.find((g) => g.id === 'G4')!;
			expect(g4).toMatchObject({ status: 'failed' });
			expect(g4.failures[0].code).toBe('solver_answer_rejected');
			expect(
				await reviewTemplateAction(deps, event(owner, {}), courseId, templateId, 'approve')
			).toMatchObject({
				status: 409
			});
		});

		it('keeps the status, and says so in the report, when a service does not answer', async () => {
			const fresh = (
				await createItemTemplate(db, {
					courseId,
					answerType: 'set',
					promptTemplateMd: 'Roots for n = {{n}}.',
					paramSchema: { schema_version: 1, params: { n: { type: 'integer' } } },
					generatorCode: 'def generate(rng): return {"n": 1}',
					solverCode: 'def solve(p): return {"answer": [1, 2]}',
					checkerSpec: { schema_version: 1, primitive: 'number_set' }
				})
			).id;
			const down: AuthorDeps = {
				...deps,
				gatePorts: () => {
					const ports = fakePorts();
					ports.runner.runCases = () =>
						Promise.reject(new Error('the runner could not be reached'));
					return Promise.resolve(ports);
				}
			};
			expect(await runGatesAction(down, event(owner, {}), courseId, fresh)).toMatchObject({
				done: true,
				overall: 'error'
			});
			const row = (await findItemTemplate(db, fresh))!;
			expect(row.status).toBe('draft');
			expect(row.validationReport).toMatchObject({ overall: 'error' });
		});

		it('does not store the report of a run that began before an edit', async () => {
			let edited = false;
			const racing: AuthorDeps = {
				...deps,
				gatePorts: () => {
					const ports = fakePorts();
					const original = ports.runner.runCases.bind(ports.runner);
					ports.runner.runCases = async (...args) => {
						if (!edited) {
							edited = true;
							await saveTemplateAction(
								deps,
								event(owner, {
									...templateFields,
									promptTemplateMd: 'Edited while running {{n}}.'
								}),
								courseId,
								templateId
							).catch(() => undefined);
						}
						return original(...args);
					};
					return Promise.resolve(ports);
				}
			};
			expect(await runGatesAction(racing, event(owner, {}), courseId, templateId)).toMatchObject({
				status: 409,
				data: { refusal: 'stale' }
			});
			const row = (await findItemTemplate(db, templateId))!;
			expect(row).toMatchObject({ status: 'draft', validationReport: null });
			expect(row.promptTemplateMd).toBe('Edited while running {{n}}.');
		});
	});

	describe('hand-written items', () => {
		const itemFields = {
			answerType: 'math',
			promptMd: 'What is 1 + 1?',
			checkerPrimitive: 'number',
			checkerOptions: '{"expected": 2}',
			primarySkill: ''
		};

		it('is created as a draft with the key out of the layout, and shown as a client item', async () => {
			const result = await outcome(() =>
				saveItemAction(deps, event(editor, itemFields), courseId, null)
			);
			expect(result).toMatch(
				new RegExp(`^redirect 303 /courses/${courseId}/author/items/[0-9a-f-]{36}$`)
			);
			const id = result.split('/').at(-1)!;
			const form = await loadItemForm(deps, event(editor), courseId, id);
			expect(form).toMatchObject({ status: 'draft', answerType: 'math' });
			expect((form.values as Record<string, string>)['checkerPrimitive']).toBe('number');
			expect(JSON.stringify(form.preview)).not.toContain('"expected"');
			expect((await loadItems(deps, event(editor), courseId)).items.map((i) => i.id)).toContain(id);
		});

		it('is activated only when the verifier accepts its own key', async () => {
			const made = (
				await outcome(() => saveItemAction(deps, event(owner, itemFields), courseId, null))
			)
				.split('/')
				.at(-1)!;
			const rejecting: AuthorDeps = {
				...deps,
				gatePorts: () => Promise.resolve(fakePorts({ reject: true }))
			};
			expect(
				await reviewItemAction(rejecting, event(owner, {}), courseId, made, 'activate')
			).toMatchObject({
				status: 422,
				data: { refusal: 'checker_invalid' }
			});
			expect((await loadItemForm(deps, event(owner), courseId, made)).status).toBe('draft');
			expect(
				await reviewItemAction(deps, event(owner, {}), courseId, made, 'activate')
			).toMatchObject({
				done: true
			});
			expect((await loadItemForm(deps, event(owner), courseId, made)).status).toBe('active');
			expect(
				await reviewItemAction(deps, event(owner, {}), courseId, made, 'retire')
			).toMatchObject({
				done: true
			});
		});

		it('does not take an item of another course', async () => {
			const made = (
				await outcome(() => saveItemAction(deps, event(owner, itemFields), courseId, null))
			)
				.split('/')
				.at(-1)!;
			expect(await outcome(() => loadItemForm(deps, event(stranger), otherCourseId, made))).toBe(
				'http 404'
			);
		});

		it('asks for the answer type first, and fits the checkers to it', async () => {
			expect((await loadItemForm(deps, event(owner), courseId, null)).primitives).toEqual([]);
			const asked = await loadItemForm(
				deps,
				event(owner, undefined, '?type=choice'),
				courseId,
				null
			);
			expect(asked).toMatchObject({ answerType: 'choice', primitives: ['choice'] });
		});

		it('reads the options of a choice item', async () => {
			const result = await outcome(() =>
				saveItemAction(
					deps,
					event(owner, {
						answerType: 'choice',
						promptMd: 'Which is even?',
						checkerPrimitive: 'choice',
						checkerOptions: '{"expected": "b"}',
						optionId_0: 'a',
						optionText_0: 'One',
						optionId_1: 'b',
						optionText_1: 'Two'
					}),
					courseId,
					null
				)
			);
			const id = result.split('/').at(-1)!;
			const form = await loadItemForm(deps, event(owner), courseId, id);
			expect(form.values).toMatchObject({ optionId_1: 'b', optionText_1: 'Two' });
			expect(form.preview).toMatchObject({
				layout: { kind: 'choice', options: [{ id: 'a' }, { id: 'b' }] }
			});
			expect(JSON.stringify(form.preview)).not.toMatch(/"expected"/);
		});
	});
});
