import { isHttpError } from '@sveltejs/kit';
import {
	addCourseMember,
	courseSettingsFor,
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	rebuildSkillStates,
	schema,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadValidity } from './service.ts';

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

const DAY = 86_400_000;
const START = Date.UTC(2026, 2, 2, 9, 0, 0);
const LEARNERS = 6;

interface Step {
	skill: 'base' | 'top';
	mode: 'practice' | 'check';
	day: number;
	variant: number;
	ok: boolean;
}

/**
 * Every learner fails the dependant before the prerequisite is known, passes the entry gate of the
 * prerequisite, masters it with three checks on three days, is checked on new variants after a
 * delay, and then passes the dependant.
 */
const script: Step[] = [
	{ skill: 'top', mode: 'check', day: 0, variant: 0, ok: false },
	...[0, 1, 2, 3].map((n) => ({
		skill: 'base' as const,
		mode: 'practice' as const,
		day: 0,
		variant: 6 + (n % 2),
		ok: true
	})),
	{ skill: 'base', mode: 'check', day: 1, variant: 0, ok: true },
	{ skill: 'base', mode: 'check', day: 2, variant: 1, ok: true },
	{ skill: 'base', mode: 'check', day: 10, variant: 2, ok: true },
	{ skill: 'top', mode: 'check', day: 11, variant: 1, ok: true },
	{ skill: 'base', mode: 'check', day: 13, variant: 3, ok: true },
	{ skill: 'base', mode: 'check', day: 30, variant: 4, ok: false }
];

describe('the validity reports of a course', () => {
	let database: TestDatabase;
	let db: Db;
	let owner: { id: string };
	let editor: { id: string };
	let learners: { id: string }[];
	let outsider: { id: string };
	let courseId: string;

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await newUser('Owner');
		editor = await newUser('Editor');
		outsider = await newUser('Outsider');
		learners = [];
		for (let n = 0; n < LEARNERS; n++) learners.push(await newUser(`Learner${n}`));
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Algebra' });
		courseId = course.id;
		await addCourseMember(db, courseId, editor.id, 'editor');
		for (const learner of learners) await addCourseMember(db, courseId, learner.id, 'learner');

		const items: Record<string, string[]> = {};
		const skills: Record<string, string> = {};
		for (const slug of ['base', 'top']) {
			const skill = await createSkill(db, { courseId, slug, name: `Skill ${slug}` });
			skills[slug] = skill.id;
			const template = await createItemTemplate(db, {
				courseId,
				answerType: 'choice',
				promptTemplateMd: 'Question',
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			items[slug] = [];
			for (let v = 0; v < 8; v++) {
				const item = await createItem(db, {
					templateId: template.id,
					variantKey: `v${v}`,
					promptMd: `Question ${slug} ${v}`,
					expected: { schema_version: 1, correct: ['yes'] },
					checkerSpec: { schema_version: 1, primitive: 'key' },
					status: 'active'
				});
				items[slug].push(item.id);
			}
		}
		await db.insert(schema.skillEdge).values({
			courseId,
			fromSkillId: skills.base,
			toSkillId: skills.top,
			type: 'requires',
			status: 'approved'
		});

		for (const [n, learner] of learners.entries()) {
			for (const step of script) {
				await db.insert(schema.attempt).values({
					userId: learner.id,
					courseId,
					itemId: items[step.skill][step.variant],
					mode: step.mode,
					answer: { schema_version: 1, choice: step.ok ? 'yes' : 'no' },
					modality: 'choice',
					confidence: step.mode === 'check' ? 4 : null,
					durationMs: 30_000,
					submittedAt: new Date(START + step.day * DAY + n * 60_000),
					policyVersion: 2,
					// Resolved by the key, as a settled verdict leaves it.
					outcome: step.ok ? 'correct' : 'incorrect',
					outcomeSource: 'key'
				});
			}
			// A validation probe after the diagnosis on the inferred prerequisite: right for all but
			// one learner. It changes nothing in the skill log.
			const [diagnosis] = await db
				.insert(schema.studySession)
				.values({
					userId: learner.id,
					courseId,
					mode: 'diagnose',
					plan: {
						schema_version: 1,
						validation: [{ kind: 'inferred_known', item_id: items.base[5] }]
					}
				})
				.returning();
			await db.insert(schema.attempt).values({
				userId: learner.id,
				courseId,
				itemId: items.base[5],
				studySessionId: diagnosis.id,
				mode: 'diagnose',
				validation: true,
				answer: { schema_version: 1, choice: 'yes' },
				modality: 'choice',
				confidence: 3,
				submittedAt: new Date(START - DAY + n * 60_000),
				policyVersion: 2,
				outcome: n === 0 ? 'incorrect' : 'correct',
				outcomeSource: 'key'
			});
			await rebuildSkillStates(db, {
				userId: learner.id,
				courseId,
				settings: await courseSettingsFor(db, learner.id, courseId),
				policyVersion: 2
			});
		}
	});
	afterAll(async () => {
		await database.drop();
	});

	it('are for owners and editors only; a learner gets none, a stranger a 404', async () => {
		expect(await status(loadValidity(db, null, courseId))).toBe(401);
		expect(await status(loadValidity(db, outsider, courseId))).toBe(404);
		expect(await loadValidity(db, learners[0], courseId)).toBeNull();
		expect(await loadValidity(db, owner, courseId)).not.toBeNull();
	});

	it('count every learner of the course, as aggregates', async () => {
		const report = (await loadValidity(db, editor, courseId))!;
		expect(report.learners).toBe(LEARNERS);

		// Every learner mastered the prerequisite after three checks: one pace group, not judged.
		expect(report.equity.episodes).toBe(LEARNERS);
		expect(report.equity.pace.groups).toEqual([
			{ group: 'fast', episodes: LEARNERS, answers: 2 * LEARNERS, accuracy: 0.5 }
		]);
		expect(report.equity.pace.verdict).toBe('insufficient');

		// The dependant failed while the prerequisite was unknown and passed once it was known.
		expect(report.edges).toEqual([
			expect.objectContaining({
				fromName: 'Skill base',
				toName: 'Skill top',
				knownAnswers: LEARNERS,
				knownFailure: 0,
				unknownAnswers: LEARNERS,
				unknownFailure: 1,
				difference: 100,
				verdict: 'predictive'
			})
		]);

		const base = report.curves.find((row) => row.name === 'Skill base')!;
		expect(base.points.map((p) => p.answers)).toEqual(Array(9).fill(LEARNERS));
		expect(report.recall.answers).toBeGreaterThan(0);
		// Validation probes are read per kind; a kind without any is left out.
		expect(report.inferences).toEqual([
			{ kind: 'inferred_known', asked: LEARNERS, accuracy: 5 / 6, verdict: 'sound' }
		]);
		// They stay out of the replay: no learner counts as diagnosed.
		expect(report.equity.diagnosis.groups).toEqual([]);
		expect(report.band.sittings).toBe(0);
	});
});
