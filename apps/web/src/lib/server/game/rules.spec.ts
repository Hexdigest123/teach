import { POLICY_V2 } from '@teach/core';
import { createCourseWithOwner, insertPolicy, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { personRules, rulesOfPolicy } from './view.ts';

/**
 * The game rules read the policy the person's game or course stands under, never the newest
 * policy: version 3 here is the newest and gives a quest 77 XP.
 */
describe('the policy of the game rules', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
		await insertPolicy(database.db, {
			version: 3,
			params: { ...POLICY_V2, game: { ...POLICY_V2.game, quest_xp: 77 } }
		});
	});
	afterAll(() => database.drop());

	const person = async (name: string) => {
		const [row] = await database.db
			.insert(schema.user)
			.values({ name, email: `${name}@example.org` })
			.returning();
		return row;
	};

	it('reads a stored version and refuses a missing one', async () => {
		expect((await rulesOfPolicy(database.db, 2)).quest_xp).toBe(POLICY_V2.game.quest_xp);
		expect((await rulesOfPolicy(database.db, 3)).quest_xp).toBe(77);
		await expect(rulesOfPolicy(database.db, 42)).rejects.toThrow(/42/);
	});

	it("follows the game state's version, else the person's courses", async () => {
		const db = database.db;
		const ada = await person('ada');
		// The only course of this database.
		await createCourseWithOwner(db, {
			ownerId: ada.id,
			title: 'Algebra',
			subject: '',
			locale: 'en',
			examDate: null
		});
		await db.update(schema.course).set({ policyVersion: 2 });
		expect((await personRules(db, ada.id)).quest_xp).toBe(POLICY_V2.game.quest_xp);

		await db.update(schema.course).set({ policyVersion: 3 });
		expect((await personRules(db, ada.id)).quest_xp).toBe(77);

		await db.insert(schema.gameState).values({ userId: ada.id, policyVersion: 2 });
		expect((await personRules(db, ada.id)).quest_xp).toBe(POLICY_V2.game.quest_xp);
	});
});
