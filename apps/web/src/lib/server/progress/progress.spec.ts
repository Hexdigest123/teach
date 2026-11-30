import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	addCourseMember,
	addVerdict,
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	getEnrollmentSettings,
	listSkillStates,
	rebuildSkillStates,
	resolveAttemptAndUpdateState,
	schema
} from '@teach/db';
import { prerequisiteStatuses } from '@teach/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import { loadProgress, loadSkillPage, loadSkills, type ProgressDeps } from './progress.ts';
import { loadSettings, saveSettingsAction } from './settings.ts';

// The authorisation of every route of the progress screens, the settings form, and the one
// integration test of the milestone: attempts of a learner in the real database, the rebuild of
// skill_state, and the data of the progress route with the three numbers and the forecast.

const DAY = 86_400_000;
/** Noon UTC on 2026-03-02: a time that falls on the same calendar day in every zone of Europe. */
const START = Date.UTC(2026, 2, 2, 12, 0, 0);
/** The moment the learner looks at the screens: day 7. */
const NOW = new Date(START + 7 * DAY);

type Outcome = 'correct' | 'incorrect';

interface Step {
	skill: 0 | 1;
	mode: 'practice' | 'check';
	day: number;
	item: number;
	outcome: Outcome;
	confidence?: number;
}

/**
 * Skill 0 is practised on day 0 and checked on days 1, 3 and 6, the last time wrongly and on an
 * item it had seen. Skill 1 is checked on day 0 and, wrongly, on day 2. Skill 2 is never touched.
 * Worked out by hand in the test below.
 */
const script: Step[] = [
	{ skill: 0, mode: 'practice', day: 0, item: 0, outcome: 'correct' },
	{ skill: 0, mode: 'check', day: 1, item: 1, outcome: 'correct', confidence: 4 },
	{ skill: 0, mode: 'check', day: 3, item: 2, outcome: 'correct', confidence: 3 },
	{ skill: 0, mode: 'check', day: 6, item: 2, outcome: 'incorrect', confidence: 4 },
	{ skill: 1, mode: 'check', day: 0, item: 0, outcome: 'correct', confidence: 2 },
	{ skill: 1, mode: 'check', day: 2, item: 1, outcome: 'incorrect', confidence: 3 }
];

const statusOf = async (run: () => unknown): Promise<number | 'redirect' | 'ok'> => {
	const thrown = await thrownBy(async () => {
		await run();
	});
	if (thrown === undefined) return 'ok';
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
};

describe('progress, skills and settings of a course', () => {
	let t: TestAuth;
	let deps: ProgressDeps;
	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let stranger: TestPerson;
	let courseId: string;
	let otherCourseId: string;
	let skillIds: string[] = [];
	let otherSkillId: string;
	const items: string[][] = [];

	const get = (person: TestPerson | null, path: string) => eventFor(t, { person, path });
	const post = async (person: TestPerson | null, form: Record<string, string>) => {
		const base = await eventFor(t, { person, path: `/courses/${courseId}/settings`, form });
		return base;
	};
	const settingsForm = (change: Record<string, string> = {}) => ({
		examDate: '2026-06-30',
		retention: '90',
		minutes: '25',
		accent: 'violet',
		...change
	});

	beforeAll(async () => {
		t = await createTestAuth();
		const db = t.database.db;
		deps = { db, now: () => NOW };
		owner = await createPerson(t);
		editor = await createPerson(t);
		learner = await createPerson(t);
		stranger = await createPerson(t);

		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Linear algebra' });
		courseId = course.id;
		await addCourseMember(db, courseId, editor.id, 'editor');
		await addCourseMember(db, courseId, learner.id, 'learner');
		const other = await createCourseWithOwner(db, { ownerId: stranger.id, title: 'Biology' });
		otherCourseId = other.id;

		const make = async (forCourse: string, slug: string) => {
			const skill = await createSkill(db, {
				courseId: forCourse,
				slug,
				name: `Skill ${slug}`,
				status: 'approved',
				examWeight: 0.2
			});
			const template = await createItemTemplate(db, {
				courseId: forCourse,
				answerType: 'choice',
				promptTemplateMd: 'Question',
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			const ids: string[] = [];
			for (let variant = 0; variant < 4; variant += 1) {
				const created = await createItem(db, {
					templateId: template.id,
					variantKey: `v${variant}`,
					promptMd: `Question ${slug} ${variant}`,
					expected: { schema_version: 1, correct: ['yes'] },
					checkerSpec: { schema_version: 1, primitive: 'key' },
					status: 'active'
				});
				ids.push(created.id);
			}
			return { skill, ids };
		};
		for (const slug of ['eigenvalues', 'diagonalisation', 'jordan-form']) {
			const made = await make(courseId, slug);
			skillIds.push(made.skill.id);
			items.push(made.ids);
		}
		otherSkillId = (await make(otherCourseId, 'cells')).skill.id;

		for (const step of script) {
			const [row] = await db
				.insert(schema.attempt)
				.values({
					userId: learner.id,
					courseId,
					itemId: items[step.skill][step.item],
					mode: step.mode,
					answer: { schema_version: 1, choice: 'yes' },
					modality: 'choice',
					confidence: step.confidence ?? null,
					durationMs: 45_000,
					submittedAt: new Date(START + step.day * DAY),
					policyVersion: 1
				})
				.returning();
			await addVerdict(db, {
				attemptId: row.id,
				source: 'key',
				outcome: step.outcome,
				engineVersion: 'key-1'
			});
			await resolveAttemptAndUpdateState(db, row.id);
		}
		await rebuildSkillStates(db, { userId: learner.id, courseId });
	});
	afterAll(async () => {
		skillIds = [];
		await t.cleanup();
	});

	describe('who may read and change what', () => {
		const loaders: [string, (person: TestPerson | null) => Promise<unknown>][] = [
			[
				'progress',
				async (person) =>
					loadProgress(deps, await get(person, `/courses/${courseId}/progress`), courseId)
			],
			[
				'skill path',
				async (person) =>
					loadSkills(deps, await get(person, `/courses/${courseId}/skills`), courseId, 'path')
			],
			[
				'skill list',
				async (person) =>
					loadSkills(deps, await get(person, `/courses/${courseId}/skills/list`), courseId, 'list')
			],
			[
				'skill map',
				async (person) =>
					loadSkills(deps, await get(person, `/courses/${courseId}/skills/map`), courseId, 'map')
			],
			[
				'one skill',
				async (person) =>
					loadSkillPage(
						deps,
						await get(person, `/courses/${courseId}/skills/${skillIds[0]}`),
						courseId,
						skillIds[0]
					)
			],
			[
				'settings',
				async (person) =>
					loadSettings(deps, await get(person, `/courses/${courseId}/settings`), courseId)
			],
			[
				'saving the settings',
				async (person) =>
					saveSettingsAction(deps, await post(person, settingsForm({ minutes: '20' })), courseId)
			]
		];

		for (const [name, run] of loaders) {
			it(`${name}: signed-out people are sent to sign in, outsiders get a 404`, async () => {
				expect(await statusOf(() => run(null))).toBe('redirect');
				expect(await statusOf(() => run(stranger))).toBe(404);
			});

			it(`${name}: a learner, an editor and the owner may open it`, async () => {
				expect(await statusOf(() => run(learner))).toBe('ok');
				expect(await statusOf(() => run(editor))).toBe('ok');
				expect(await statusOf(() => run(owner))).toBe('ok');
			});
		}

		it('does not show a skill of another course, nor one that does not exist', async () => {
			for (const skill of [otherSkillId, '00000000-0000-4000-8000-000000000000', 'nonsense']) {
				expect(
					await statusOf(async () =>
						loadSkillPage(
							deps,
							await get(learner, `/courses/${courseId}/skills/${skill}`),
							courseId,
							skill
						)
					)
				).toBe(404);
			}
		});

		it('keeps the settings of each person apart', async () => {
			await saveSettingsAction(
				deps,
				await post(editor, settingsForm({ accent: 'pink', minutes: '45' })),
				courseId
			);
			const mine = await getEnrollmentSettings(t.database.db, editor.id, courseId);
			const theirs = await getEnrollmentSettings(t.database.db, owner.id, courseId);
			expect(mine).toMatchObject({ accent: 'pink', dailyMinutes: 45 });
			expect(theirs.accent).not.toBe('pink');
			expect(theirs.dailyMinutes).toBe(20);
		});
	});

	describe('the settings form', () => {
		const refusal = async (change: Record<string, string>) => {
			const result = (await saveSettingsAction(
				deps,
				await post(owner, settingsForm(change)),
				courseId
			)) as { status?: number; data?: { problem?: string; values?: Record<string, string> } };
			return result;
		};

		it('says what is wrong, keeps what was typed and saves nothing', async () => {
			const before = await getEnrollmentSettings(t.database.db, owner.id, courseId);
			const cases: [Record<string, string>, string][] = [
				[{ examDate: '2026-02-30' }, 'invalid_exam_date'],
				[{ examDate: '2026-03-01' }, 'exam_date_past'],
				[{ retention: '79' }, 'invalid_retention'],
				[{ retention: '96' }, 'invalid_retention'],
				[{ retention: 'high' }, 'invalid_retention'],
				[{ minutes: '4' }, 'invalid_minutes'],
				[{ minutes: '481' }, 'invalid_minutes'],
				[{ accent: 'plaid' }, 'invalid_accent']
			];
			for (const [change, problem] of cases) {
				const result = await refusal(change);
				expect(result.status, problem).toBe(400);
				expect(result.data?.problem, problem).toBe(problem);
				expect(result.data?.values).toMatchObject(change);
			}
			expect(await getEnrollmentSettings(t.database.db, owner.id, courseId)).toEqual(before);
		});

		it('saves the four settings and derives the skill states again when the exam date moves', async () => {
			const db = t.database.db;
			const before = await listSkillStates(db, learner.id, courseId);
			expect(before.length).toBeGreaterThan(0);
			const result = await saveSettingsAction(
				deps,
				await post(learner, settingsForm({ examDate: '2026-03-10', retention: '85' })),
				courseId
			);
			expect(result).toMatchObject({ saved: true, accent: 'violet' });
			expect(await getEnrollmentSettings(db, learner.id, courseId)).toEqual({
				examDate: '2026-03-10',
				targetRetention: 0.85,
				dailyMinutes: 25,
				accent: 'violet'
			});
			// An exam on day 8 caps every interval before it: nothing is due after the eve of it.
			const after = await listSkillStates(db, learner.id, courseId);
			const latest = Math.max(...after.map((row) => row.dueAt?.getTime() ?? 0));
			expect(latest).toBeLessThanOrEqual(Date.UTC(2026, 2, 10));
		});
	});

	it('layers the skills by the approved edges of the graph and tells what stands in the way', async () => {
		const db = t.database.db;
		const [a, b, c] = skillIds as [string, string, string];
		await db.insert(schema.skillEdge).values([
			{ courseId, fromSkillId: a, toSkillId: b, type: 'requires', status: 'approved' },
			{ courseId, fromSkillId: b, toSkillId: c, type: 'requires', status: 'approved' },
			// A draft edge is not for learners.
			{ courseId, fromSkillId: a, toSkillId: c, type: 'requires', status: 'draft' }
		]);
		const data = await loadSkills(
			deps,
			await get(learner, `/courses/${courseId}/skills`),
			courseId,
			'path'
		);
		expect(data.stages.map((stage) => stage.skills.map((skill) => skill.id))).toEqual([
			[a],
			[b],
			[c]
		]);
		expect(data.edges).toHaveLength(2);
		// What stands in the way of the last skill is the skill before it, unless that one is known.
		const before = data.skills.find((skill) => skill.id === b)!;
		const last = data.skills.find((skill) => skill.id === c)!;
		if (last.status === 'unseen') {
			expect(last.needs.map((need) => need.id)).toEqual(
				prerequisiteStatuses.includes(before.status) ? [] : [b]
			);
		}
	});

	// The one integration test of the milestone.
	it('shows the three numbers and the forecast of a learner from the attempts in the database', async () => {
		const db = t.database.db;
		await saveSettingsAction(
			deps,
			await post(learner, settingsForm({ examDate: '', retention: '90' })),
			courseId
		);
		const states = await listSkillStates(db, learner.id, courseId);

		const data = await loadProgress(
			deps,
			await get(learner, `/courses/${courseId}/progress`),
			courseId
		);

		// Delayed accuracy: the checks of day 1, 3 and 6 of skill 0 and day 2 of skill 1 came a day
		// or more after an earlier attempt on the skill; two of the four were right.
		expect(data.numbers.delayed).toEqual({ value: 0.5, n: 4 });
		// Variant accuracy: five checks, four on tasks not tried before (the repeated item of day 6
		// does not count), three of them right.
		expect(data.numbers.variants.n).toBe(4);
		expect(data.numbers.variants.value).toBeCloseTo(0.75, 10);
		// Calibration: stated 0.95, 0.75, 0.95, 0.5 and 0.75 against three right of five.
		expect(data.numbers.calibration.n).toBe(5);
		expect(data.numbers.calibration.value).toBeCloseTo(
			(0.95 + 0.75 + 0.95 + 0.5 + 0.75) / 5 - 0.6,
			10
		);

		// The counts come from the derived states, and an untouched skill is unseen.
		expect(data.skillCount).toBe(3);
		expect(Object.values(data.counts).reduce((sum, count) => sum + count, 0)).toBe(3);
		const stored = Object.fromEntries(states.map((row) => [row.skillId, row.status]));
		expect(data.counts.unseen).toBeGreaterThanOrEqual(1);
		for (const status of [
			'unseen',
			'provisional',
			'learning',
			'consolidating',
			'mastered'
		] as const) {
			const expected = skillIds.filter((id) => (stored[id] ?? 'unseen') === status).length;
			expect(data.counts[status], status).toBe(expected);
		}

		// The forecast: fourteen days from the day of the learner, every planned check on its day.
		expect(data.forecast.days).toHaveLength(14);
		expect(data.forecast.days[0].day).toBe('2026-03-09');
		const planned = states.filter((row) => row.dueAt !== null);
		const shown = data.forecast.days.reduce((sum, day) => sum + day.count, 0);
		expect(shown + data.forecast.later).toBe(planned.length);
		const overdue = planned.filter(
			(row) => row.dueAt!.getTime() < START + 7 * DAY - 12 * 3_600_000
		);
		expect(data.forecast.overdue).toBeGreaterThanOrEqual(0);
		expect(data.forecast.overdue).toBeLessThanOrEqual(overdue.length + 1);
		for (const day of data.forecast.days) expect(day.minutes).toBe(day.count * 2);

		// The numbers of one skill use its own log only: skill 1 has one delayed check, wrong.
		const one = await loadSkillPage(
			deps,
			await get(learner, `/courses/${courseId}/skills/${skillIds[1]}`),
			courseId,
			skillIds[1]
		);
		expect(one.numbers.delayed).toEqual({ value: 0, n: 1 });
		expect(one.history).toHaveLength(2);
		expect(one.history[0].source).toBe('key');
		expect(one.skill.status).toBe(stored[skillIds[1]] ?? 'unseen');
	});
});
