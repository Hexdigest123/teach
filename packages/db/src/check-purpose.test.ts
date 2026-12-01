import type { TemplatePurpose } from '@teach/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourse } from './queries/course';
import { createItem, createItemTemplate, createSkill } from './index';
import { listCalibrationTaskIds } from './queries/mock';
import { listActiveProofItems } from './queries/study';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

/** The calibration exam and the proof checks draw only check items that are not held out. */
describe('check items of the calibration exam and the proof checks', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let courseId: string;
	let skillId: string;
	const ids = new Map<string, string>();

	const make = async (
		key: string,
		purpose: TemplatePurpose,
		extra: { proof?: boolean; exam?: boolean; heldout?: boolean }
	) => {
		const template = await createItemTemplate(db, {
			courseId,
			answerType: extra.proof ? 'proof' : 'choice',
			promptTemplateMd: key,
			purpose,
			skills: [{ skillId, role: 'primary' }]
		});
		const made = await createItem(db, {
			templateId: template.id,
			variantKey: key,
			promptMd: key,
			checkerSpec: { schema_version: 1, primitive: extra.proof ? 'rubric' : 'key' },
			...(extra.exam ? { source: 'exam' as const } : {}),
			heldout: extra.heldout ?? false,
			status: 'active'
		});
		ids.set(key, made.id);
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'purpose@example.org' })
			.returning();
		courseId = (await createCourse(db, { ownerId: person!.id, title: 'Purpose' })).id;
		skillId = (await createSkill(db, { courseId, slug: 's', name: 'S' })).id;
		await make('exam-check', 'check', { exam: true });
		await make('exam-practice', 'practice', { exam: true });
		await make('exam-probe', 'probe', { exam: true });
		await make('exam-heldout', 'check', { exam: true, heldout: true });
		await make('proof-check', 'check', { proof: true });
		await make('proof-practice', 'practice', { proof: true });
		await make('proof-heldout', 'check', { proof: true, heldout: true });
	});
	afterAll(() => database.drop());

	it('draws the calibration exam from exam tasks of check templates only', async () => {
		const tasks = await listCalibrationTaskIds(db, courseId);
		expect(tasks.map((task) => task.itemId)).toEqual([ids.get('exam-check')]);
	});

	it('takes proof checks from check templates that are not held out', async () => {
		const proofs = await listActiveProofItems(db, courseId);
		expect(proofs.map((proof) => proof.itemId)).toEqual([ids.get('proof-check')]);
	});
});
