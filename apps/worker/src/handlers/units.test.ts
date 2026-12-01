import {
	createCourseWithOwner,
	createSkill,
	listPathPasses,
	listUnits,
	recordPathPasses,
	schema,
	user
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import type { ModelGateway } from '@teach/ingest';
import { unitSetHash } from '@teach/jobs';
import { UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobContext } from '../handler';
import { createUnitsHandler } from './units';

let database: TestDatabase;
let ownerId: string;
let courseId: string;
/** By slug. */
const ids: Record<string, string> = {};

beforeAll(async () => {
	database = await createTestDatabase();
	const [owner] = await database.db
		.insert(user)
		.values({ name: 'Owner', email: 'units-handler@example.org' })
		.returning();
	ownerId = owner!.id;
	courseId = (await createCourseWithOwner(database.db, { ownerId, title: 'BWL' })).id;
	for (const slug of ['nachfrage', 'angebot', 'gleichgewicht', 'elastizitaet']) {
		ids[slug] = (
			await createSkill(database.db, { courseId, slug, name: slug, status: 'approved' })
		).id;
	}
	// A draft skill is not grouped.
	await createSkill(database.db, { courseId, slug: 'entwurf', name: 'Entwurf' });
	await database.db.insert(schema.skillEdge).values([
		{
			courseId,
			fromSkillId: ids.nachfrage!,
			toSkillId: ids.gleichgewicht!,
			type: 'requires',
			status: 'approved'
		},
		{
			courseId,
			fromSkillId: ids.angebot!,
			toSkillId: ids.gleichgewicht!,
			type: 'requires',
			status: 'approved'
		}
	]);
});

afterAll(async () => {
	await database?.drop();
});

/** A gateway that gives the answers in turn and keeps the user message of every call. */
function fakeGateway(answers: unknown[]) {
	const messages: string[] = [];
	const gateway: ModelGateway = {
		generateObject: (args) => {
			const content = args.messages[0]!.content;
			messages.push(typeof content === 'string' ? content : '');
			const value = answers.shift();
			return Promise.resolve(
				(value === undefined
					? { ok: false, reason: 'budget_reached' }
					: { ok: true, value, model: 'fake' }) as never
			);
		},
		embed: () => Promise.reject(new Error('no embeddings here'))
	};
	return { gateway, messages };
}

const context = (input: { courseId: string; unitSetHash: string }): JobContext<typeof input> => ({
	run: { id: '0197a0a0-0000-7000-8000-00000000000c', userId: ownerId } as never,
	input,
	attempt: 1,
	db: database.db,
	progress: () => Promise.resolve(),
	async commit(effect) {
		await database.db.transaction(async (tx) => effect?.(tx));
		return true;
	}
});

const hash = 'c'.repeat(64);

const good = {
	units: [
		{
			title: 'Angebot und Nachfrage',
			summary: 'Du liest Angebots- und Nachfragekurven.',
			skills: ['angebot', 'nachfrage']
		},
		{ title: 'Marktgleichgewicht', summary: null, skills: ['gleichgewicht', 'elastizitaet'] }
	]
};

describe('factory.units', () => {
	it('stores the units the model gives when they keep the prerequisite order', async () => {
		// Before, the path showed one derived unit (all four skills, the roots first by slug); its
		// opened chest and passed review move to the stored unit that takes most of its skills.
		await recordPathPasses(database.db, ownerId, courseId, [
			{ nodeKey: `unit:derived-${ids.angebot}:chest`, kind: 'chest', sessionId: null },
			{ nodeKey: `unit:derived-${ids.angebot}:review`, kind: 'lesson', sessionId: null }
		]);
		const { gateway, messages } = fakeGateway([good]);
		await createUnitsHandler({ forDb: () => ({ gateway }) })(
			context({ courseId, unitSetHash: hash })
		);
		expect(messages).toHaveLength(1);
		expect(messages[0]).toContain('German (de)');
		expect(messages[0]).toContain('nachfrage -> gleichgewicht');
		expect(messages[0]).not.toContain('entwurf');
		const units = await listUnits(database.db, courseId);
		expect(
			units.map(({ title, summary, source, skillIds }) => ({ title, summary, source, skillIds }))
		).toEqual([
			{
				title: 'Angebot und Nachfrage',
				summary: 'Du liest Angebots- und Nachfragekurven.',
				source: 'model',
				skillIds: [ids.angebot, ids.nachfrage]
			},
			{
				title: 'Marktgleichgewicht',
				summary: null,
				source: 'model',
				skillIds: [ids.gleichgewicht, ids.elastizitaet]
			}
		]);
		const passes = await listPathPasses(database.db, ownerId, courseId);
		expect(passes.map((pass) => [pass.nodeKey, pass.kind]).sort()).toEqual([
			[`unit:${units[0]!.id}:chest`, 'chest'],
			[`unit:${units[0]!.id}:review`, 'lesson']
		]);
	});

	it('asks once more with the errors when the first answer breaks the rules', async () => {
		const bad = {
			units: [
				{ title: 'Gleichgewicht', summary: null, skills: ['gleichgewicht', 'nachfrage'] },
				{ title: 'Rest', summary: null, skills: ['angebot', 'unbekannt'] }
			]
		};
		const { gateway, messages } = fakeGateway([bad, good]);
		const before = await listUnits(database.db, courseId);
		await createUnitsHandler({ forDb: () => ({ gateway }) })(
			context({ courseId, unitSetHash: hash })
		);
		expect(messages).toHaveLength(2);
		expect(messages[0]).not.toContain('previous answer');
		expect(messages[1]).toContain('Your previous answer was not valid');
		expect(messages[1]).toContain('gleichgewicht (unit 1) requires nachfrage');
		expect(messages[1]).toContain('unbekannt');
		expect(messages[1]).toContain('elastizitaet is in no unit');
		const units = await listUnits(database.db, courseId);
		expect(units.map((unit) => [unit.title, unit.source])).toEqual([
			['Angebot und Nachfrage', 'model'],
			['Marktgleichgewicht', 'model']
		]);
		// Regrouped the same way, the units keep their ids.
		expect(units.map((unit) => unit.id)).toEqual(before.map((unit) => unit.id));
	});

	it('falls back to the derived units when the second answer breaks the rules as well', async () => {
		const bad = {
			units: [{ title: 'Alles', summary: null, skills: ['gleichgewicht', 'nachfrage', 'angebot'] }]
		};
		const { gateway, messages } = fakeGateway([bad, bad]);
		await createUnitsHandler({ forDb: () => ({ gateway }) })(
			context({ courseId, unitSetHash: hash })
		);
		expect(messages).toHaveLength(2);
		const units = await listUnits(database.db, courseId);
		expect(units.every((unit) => unit.source === 'derived')).toBe(true);
		const order = units.flatMap((unit) => unit.skillIds);
		expect(new Set(order)).toEqual(new Set(Object.values(ids)));
		expect(order.indexOf(ids.gleichgewicht!)).toBeGreaterThan(order.indexOf(ids.nachfrage!));
		expect(order.indexOf(ids.gleichgewicht!)).toBeGreaterThan(order.indexOf(ids.angebot!));
	});

	it('derives the units of a course with fewer than 2 approved skills without a model call', async () => {
		const small = (await createCourseWithOwner(database.db, { ownerId, title: 'Klein' })).id;
		const only = await createSkill(database.db, {
			courseId: small,
			slug: 'einzig',
			name: 'Einzige Fertigkeit',
			status: 'approved'
		});
		const forDb = vi.fn(() => ({ gateway: fakeGateway([]).gateway }));
		await createUnitsHandler({ forDb })(context({ courseId: small, unitSetHash: hash }));
		expect(forDb).not.toHaveBeenCalled();
		const units = await listUnits(database.db, small);
		expect(units.map(({ title, source, skillIds }) => ({ title, source, skillIds }))).toEqual([
			{ title: 'Einzige Fertigkeit', source: 'derived', skillIds: [only.id] }
		]);
	});

	it('ends at once on a reached budget and keeps the units it had', async () => {
		const before = await listUnits(database.db, courseId);
		const { gateway } = fakeGateway([]);
		await expect(
			createUnitsHandler({ forDb: () => ({ gateway }) })(context({ courseId, unitSetHash: hash }))
		).rejects.toBeInstanceOf(UnrecoverableError);
		expect(await listUnits(database.db, courseId)).toEqual(before);
	});

	it('is keyed by the skills and the edges between them, in any order', () => {
		const edges = [
			{ from: 'a', to: 'b' },
			{ from: 'b', to: 'c' }
		];
		expect(unitSetHash(['a', 'b', 'c'], edges)).toBe(
			unitSetHash(['c', 'a', 'b'], edges.toReversed())
		);
		expect(unitSetHash(['a', 'b', 'c'], edges)).not.toBe(unitSetHash(['a', 'b', 'c'], [edges[0]!]));
		// An edge to a skill that is not approved does not count.
		expect(unitSetHash(['a', 'b'], edges)).toBe(unitSetHash(['a', 'b'], [edges[0]!]));
	});
});
