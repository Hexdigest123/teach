import { answerTypes, toClientItem } from '@teach/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findServerItem } from '../queries/item';
import { createTestDatabase, type TestDatabase } from '../testing';
import * as schema from '../schema';
import { m2Answers, m2Items, seedM2Course } from './index';

describe('the course of M2', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(async () => {
		await database.drop();
	});

	it('has about twenty items that cover every answer type, each with an answer pair', () => {
		expect(m2Items.length).toBeGreaterThanOrEqual(18);
		expect(new Set(m2Items.map((item) => item.answerType))).toEqual(
			new Set(answerTypes.filter((type) => type !== 'proof'))
		);
		expect(new Set(m2Items.map((item) => item.key)).size).toBe(m2Items.length);
		for (const item of m2Items) expect(m2Answers[item.key]).toBeDefined();
	});

	it('is stored with an active item for every task, and no item shows its key to a browser', async () => {
		const [owner] = await database.db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		const { course, itemIds } = await seedM2Course(database.db, owner!.id);
		expect(itemIds).toHaveLength(m2Items.length);
		for (const [index, id] of itemIds.entries()) {
			const server = await findServerItem(database.db, id);
			expect(server?.courseId).toBe(course.id);
			expect(server?.status).toBe('active');
			const client = JSON.stringify(toClientItem(server!));
			expect(client).not.toContain('primitive');
			expect(client).not.toContain('Solution');
			if (m2Items[index]!.answerType === 'code') {
				expect(client).not.toContain('hidden');
			}
		}
	});
});
