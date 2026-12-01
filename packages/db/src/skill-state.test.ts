import {
	badgeKinds,
	CURRENT_POLICY_VERSION,
	dayStart,
	POLICY_V2,
	type PolicyParams
} from '@teach/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addVerdict } from './queries/attempt';
import { createCourse } from './queries/course';
import { createItem } from './queries/item';
import { createItemTemplate } from './queries/item-template';
import { insertPolicy } from './queries/policy';
import { createSkill } from './queries/skill';
import {
	checkSkillStates,
	listDueSkillStates,
	listReviewLog,
	listSkillStates,
	loadSkillLog,
	rebuildSkillStates,
	resolveAttemptAndUpdateState,
	runRecomputeJob,
	type CourseSettings
} from './queries/skill-state';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const DAY = 86_400_000;

const without = <T extends object, K extends keyof T>(row: T, ...keys: K[]): Omit<T, K> => {
	const copy = { ...row };
	for (const key of keys) delete copy[key];
	return copy;
};
const START = Date.UTC(2026, 2, 2, 8, 0, 0);

interface Step {
	skill: 0 | 1 | 2;
	mode: 'diagnose' | 'introduce' | 'practice' | 'check';
	day: number;
	ok: boolean;
	confidence?: number;
	/** Minutes after the start of the day. */
	minute?: number;
}

/**
 * Skill 0 is practised, then checked on three days and mastered, then lapses. Skill 1 is
 * diagnosed, confirmed, and fails a check. Skill 2 is only introduced.
 */
const script: Step[] = [
	{ skill: 0, mode: 'introduce', day: 0, ok: true },
	{ skill: 0, mode: 'practice', day: 0, ok: true },
	{ skill: 0, mode: 'practice', day: 0, ok: true },
	{ skill: 0, mode: 'practice', day: 1, ok: true },
	{ skill: 0, mode: 'practice', day: 1, ok: true },
	{ skill: 1, mode: 'diagnose', day: 1, ok: true, confidence: 4 },
	{ skill: 0, mode: 'check', day: 2, ok: true, confidence: 3 },
	{ skill: 1, mode: 'check', day: 3, ok: true, confidence: 3 },
	{ skill: 0, mode: 'check', day: 6, ok: true, confidence: 3 },
	{ skill: 2, mode: 'introduce', day: 6, ok: true },
	{ skill: 1, mode: 'check', day: 9, ok: false, confidence: 3 },
	{ skill: 0, mode: 'check', day: 21, ok: true, confidence: 4 },
	{ skill: 0, mode: 'check', day: 40, ok: false, confidence: 4 }
];

describe('skill state against the real database', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	let counter = 0;

	async function world() {
		const [learner] = await db
			.insert(schema.user)
			.values({
				name: 'Learner',
				email: `learner${++counter}@example.org`,
				timeZone: 'Europe/Berlin'
			})
			.returning();
		const course = await createCourse(db, { ownerId: learner!.id, title: 'Linear algebra' });
		const skills = [];
		const items: string[][] = [];
		for (const slug of ['eigenvalues', 'diagonalisation', 'jordan-form']) {
			const skill = await createSkill(db, { courseId: course.id, slug, name: slug });
			const template = await createItemTemplate(db, {
				courseId: course.id,
				answerType: 'choice',
				promptTemplateMd: 'Question',
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			const ids: string[] = [];
			for (let v = 0; v < 8; v++) {
				const created = await createItem(db, {
					templateId: template.id,
					variantKey: `v${v}`,
					promptMd: `Question ${slug} ${v}`,
					expected: { schema_version: 1, correct: ['yes'] },
					checkerSpec: { schema_version: 1, primitive: 'key' },
					status: 'active'
				});
				ids.push(created.id);
			}
			skills.push(skill);
			items.push(ids);
		}
		const settings: CourseSettings = {
			edges: [
				{ from: skills[0]!.id, to: skills[1]!.id },
				{ from: skills[1]!.id, to: skills[2]!.id }
			]
		};
		return { learner: learner!, course, skills, items, settings };
	}

	type World = Awaited<ReturnType<typeof world>>;

	/** Writes one attempt and its verdict, at a controlled time, and returns its id. */
	async function answer(w: World, step: Step, variant: number) {
		const submittedAt = new Date(START + step.day * DAY + (step.minute ?? 0) * 60_000);
		const [row] = await db
			.insert(schema.attempt)
			.values({
				userId: w.learner.id,
				courseId: w.course.id,
				itemId: w.items[step.skill]![variant]!,
				mode: step.mode,
				answer: { schema_version: 1, choice: step.ok ? 'yes' : 'no' },
				modality: 'choice',
				confidence: step.confidence ?? null,
				durationMs: 45_000,
				submittedAt,
				policyVersion: 1
			})
			.returning();
		await addVerdict(db, {
			attemptId: row!.id,
			source: 'key',
			outcome: step.ok ? 'correct' : 'incorrect',
			engineVersion: 'key-1'
		});
		return row!.id;
	}

	/** Rows without the columns that differ between a write and a rewrite. */
	const plain = async (w: World) =>
		(await listSkillStates(db, w.learner.id, w.course.id)).map((row) =>
			without(row, 'createdAt', 'updatedAt')
		);
	const reviews = async (w: World) => {
		const out = [];
		for (const skill of w.skills) {
			for (const row of await listReviewLog(db, w.learner.id, skill.id)) {
				out.push(without(row, 'id', 'createdAt'));
			}
		}
		return out.sort((a, b) => a.attemptId.localeCompare(b.attemptId));
	};

	it('rebuilds skill_state from the log equal to the incremental result', async () => {
		const w = await world();
		const ids: string[] = [];
		for (const [index, step] of script.entries()) ids.push(await answer(w, step, index % 8));

		// Resolve in log order, except that two attempts of skill 1 resolve the wrong way round.
		const order = [...ids.keys()];
		const late = ids.indexOf(ids[7]!);
		const later = ids.indexOf(ids[10]!);
		[order[late], order[later]] = [order[later]!, order[late]!];
		for (const index of order) {
			await resolveAttemptAndUpdateState(db, ids[index]!, { settings: w.settings });
		}

		const incremental = await plain(w);
		const incrementalReviews = await reviews(w);
		expect(incremental.length).toBeGreaterThanOrEqual(3);

		// Nothing is out of step with the log.
		const report = await checkSkillStates(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			settings: w.settings
		});
		expect(report).toMatchObject({
			differences: [],
			missingReviews: [],
			extraReviews: [],
			otherPolicyRows: 0
		});

		// Rebuild from the log: the same rows and the same review log.
		await rebuildSkillStates(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			settings: w.settings
		});
		expect(await plain(w)).toEqual(incremental);
		expect(await reviews(w)).toEqual(incrementalReviews);

		// What the states say under version 2: skill 0 lapsed once after mastery and stays mastered
		// (two failed checks in a row demote), skill 1 fell back, skill 2 is learning.
		const byName = (index: number) =>
			incremental.find((row) => row.skillId === w.skills[index]!.id)!;
		expect(byName(0)).toMatchObject({ status: 'mastered', lapses: 1 });
		expect(byName(1)).toMatchObject({ status: 'consolidating', lapses: 1 });
		expect(byName(2)).toMatchObject({ status: 'learning', dueAt: null });
		expect(byName(0).dueAt).not.toBeNull();

		// The grade is on the attempt, and equals the one in the review log.
		const graded = await db
			.select({ id: schema.attempt.id, grade: schema.attempt.fsrsGrade })
			.from(schema.attempt)
			.where(eq(schema.attempt.userId, w.learner.id));
		const logged = new Map(incrementalReviews.map((row) => [row.attemptId, row.grade]));
		for (const row of graded) {
			expect(row.grade ?? null).toBe(logged.get(row.id) ?? null);
		}
		expect(incrementalReviews).toHaveLength(6);
	});

	it('reads the day of the learner, not the day of the server', async () => {
		const w = await world();
		await answer(w, { skill: 0, mode: 'practice', day: 0, ok: true, minute: 23 * 60 + 30 }, 0);
		const [entry] = await loadSkillLog(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			includePending: true
		});
		// 23:30 UTC on 2 March is half past midnight in Berlin: 3 March.
		expect(entry!.localDay).toBe('2026-03-03');
		expect(entry!.skillId).toBe(w.skills[0]!.id);
		expect(entry!.itemLevel).toBe('apply');
	});

	it('corrects the state after an accepted appeal, equal to a rebuild', async () => {
		const w = await world();
		const ids: string[] = [];
		for (const [index, step] of script.slice(0, 8).entries()) {
			ids.push(await answer(w, step, index));
		}
		for (const id of ids) await resolveAttemptAndUpdateState(db, id, { settings: w.settings });
		const wrongAttempt = ids[6]!; // the first check of skill 0, judged correct
		await addVerdict(db, {
			attemptId: wrongAttempt,
			source: 'key',
			outcome: 'incorrect',
			engineVersion: 'key-2'
		});
		await resolveAttemptAndUpdateState(db, wrongAttempt, {
			settings: w.settings,
			correction: true
		});
		const corrected = await plain(w);
		const report = await checkSkillStates(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			settings: w.settings
		});
		expect(report.differences).toEqual([]);
		expect(report.missingReviews).toEqual([]);
		await rebuildSkillStates(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			settings: w.settings
		});
		expect(await plain(w)).toEqual(corrected);
		const [reviewed] = await listReviewLog(db, w.learner.id, w.skills[0]!.id);
		expect(reviewed!.grade).toBe(1);
	});

	it('keeps every interval before the exam date and lists what is due', async () => {
		const w = await world();
		const exam = new Date(START + 12 * DAY).toISOString().slice(0, 10);
		const settings: CourseSettings = { ...w.settings, examDate: exam };
		const ids: string[] = [];
		const steps: Step[] = [
			...script.slice(0, 5),
			{ skill: 0, mode: 'check', day: 2, ok: true, confidence: 4 },
			{ skill: 0, mode: 'check', day: 6, ok: true, confidence: 4 }
		];
		for (const [index, step] of steps.entries()) ids.push(await answer(w, step, index));
		for (const id of ids) await resolveAttemptAndUpdateState(db, id, { settings });
		const rows = await listSkillStates(db, w.learner.id, w.course.id);
		const own = rows.find((row) => row.skillId === w.skills[0]!.id)!;
		expect(own.dueAt!.getTime()).toBeLessThan(dayStart(exam));
		for (const row of await listReviewLog(db, w.learner.id, w.skills[0]!.id)) {
			expect((row.stateAfter as { due: number }).due).toBeLessThan(dayStart(exam));
		}
		const due = await listDueSkillStates(db, w.learner.id, w.course.id, new Date(dayStart(exam)));
		expect(due.map((row) => row.skillId)).toContain(w.skills[0]!.id);
		expect(await listDueSkillStates(db, w.learner.id, w.course.id, new Date(START))).toEqual([]);
	});

	it('rebuilds the same skill_state with xp_event, game_state and badge_award empty or filled', async () => {
		const w = await world();
		const ids: string[] = [];
		for (const [index, step] of script.slice(0, 9).entries())
			ids.push(await answer(w, step, index % 8));
		for (const id of ids) await resolveAttemptAndUpdateState(db, id, { settings: w.settings });
		const rebuild = () =>
			rebuildSkillStates(db, {
				userId: w.learner.id,
				courseId: w.course.id,
				settings: w.settings
			});

		await rebuild();
		const empty = await plain(w);
		const emptyReviews = await reviews(w);

		await db.insert(schema.xpEvent).values(
			ids.map((attemptId, index) => ({
				userId: w.learner.id,
				courseId: w.course.id,
				attemptId,
				kind: 'task' as const,
				xp: 10 + index,
				localDay: '2026-03-02',
				sourceKey: `attempt:${attemptId}`,
				policyVersion: 1
			}))
		);
		await db.insert(schema.gameState).values({
			userId: w.learner.id,
			xpTotal: 500,
			xpWeek: 500,
			streakDays: 3,
			streakBest: 3,
			freezesHeld: 1,
			policyVersion: 1
		});
		await db.insert(schema.badgeAward).values({
			userId: w.learner.id,
			badge: badgeKinds[0],
			courseId: w.course.id,
			evidence: { schema_version: 1, attempts: ids.slice(0, 2) }
		});

		await rebuild();
		expect(await plain(w)).toEqual(empty);
		expect(await reviews(w)).toEqual(emptyReviews);
		// And the check, which compares the stored rows with a rebuild, finds nothing to report.
		const report = await checkSkillStates(db, {
			userId: w.learner.id,
			courseId: w.course.id,
			settings: w.settings
		});
		expect(report.differences).toEqual([]);
	});

	// Last: it adds policy version 2, under which every later test of this file would run.
	it('recomputes after a policy change and reports a stored state that lags behind', async () => {
		const w = await world();
		const ids: string[] = [];
		for (const [index, step] of script.slice(0, 5).entries())
			ids.push(await answer(w, step, index));
		for (const id of ids) await resolveAttemptAndUpdateState(db, id, { settings: w.settings });
		const first = (await plain(w)).find((row) => row.skillId === w.skills[0]!.id)!;
		expect(first.status).toBe('consolidating');
		expect(first.policyVersion).toBe(CURRENT_POLICY_VERSION);

		const stricter: PolicyParams = {
			...POLICY_V2,
			entry_gate: { ...POLICY_V2.entry_gate, min_attempts: 6 }
		};
		await insertPolicy(db, { version: 3, params: stricter, note: 'stricter entry gate' });

		// The check names the lag; the job in check mode writes nothing.
		const job = await runRecomputeJob(db, {
			courseId: w.course.id,
			mode: 'check',
			policyVersion: 3,
			settingsFor: () => w.settings
		});
		expect(job.users).toBe(1);
		expect(job.inconsistent).toHaveLength(1);
		expect(job.inconsistent[0]!.report.differences[0]).toMatchObject({ kind: 'changed' });
		expect((await plain(w)).find((row) => row.skillId === w.skills[0]!.id)!.status).toBe(
			'consolidating'
		);

		// The course moves to version 3; the job derives under the course's policy by default.
		await db
			.update(schema.course)
			.set({ policyVersion: 3 })
			.where(eq(schema.course.id, w.course.id));
		const rebuilt = await runRecomputeJob(db, {
			courseId: w.course.id,
			mode: 'rebuild',
			settingsFor: () => w.settings
		});
		expect(rebuilt.rebuilt).toBe(1);
		const after = (await plain(w)).find((row) => row.skillId === w.skills[0]!.id)!;
		expect(after).toMatchObject({ status: 'learning', policyVersion: 3 });
		const clean = await runRecomputeJob(db, {
			courseId: w.course.id,
			mode: 'check',
			policyVersion: 3,
			settingsFor: () => w.settings
		});
		expect(clean.inconsistent).toEqual([]);

		// A new attempt after the policy change is applied under the newest policy.
		const next = await answer(w, { skill: 0, mode: 'practice', day: 2, ok: true }, 5);
		const applied = await resolveAttemptAndUpdateState(db, next, { settings: w.settings });
		expect(applied.state?.counters.practiceCount).toBe(5);
		expect(applied.state?.status).toBe('learning');
	});

	it('rebuilds a state of another policy version when it is read, and the check reports it', async () => {
		const w = await world();
		// A read rebuilds with the edges stored for the course, which this world keeps none of.
		const settings: CourseSettings = {};
		await db
			.update(schema.course)
			.set({ policyVersion: 1 })
			.where(eq(schema.course.id, w.course.id));
		const ids: string[] = [];
		for (const [index, step] of script.entries()) ids.push(await answer(w, step, index % 8));
		for (const id of ids) await resolveAttemptAndUpdateState(db, id, { settings: settings });
		const skill0 = (rows: { skillId: string }[]) =>
			rows.find((row) => row.skillId === w.skills[0]!.id);
		// Under version 1 the failed check on day 40 demoted the mastered skill.
		expect(skill0(await plain(w))).toMatchObject({ status: 'consolidating', policyVersion: 1 });

		await db
			.update(schema.course)
			.set({ policyVersion: 2 })
			.where(eq(schema.course.id, w.course.id));
		const report = await runRecomputeJob(db, {
			courseId: w.course.id,
			mode: 'check',
			settingsFor: () => settings
		});
		expect(report.inconsistent[0]?.report.otherPolicyRows).toBeGreaterThan(0);
		// Read: rebuilt under the course's version 2, where one failure does not demote.
		expect(skill0(await plain(w))).toMatchObject({ status: 'mastered', policyVersion: 2 });
		const clean = await runRecomputeJob(db, {
			courseId: w.course.id,
			mode: 'check',
			settingsFor: () => settings
		});
		expect(clean.inconsistent).toEqual([]);
	});
});
