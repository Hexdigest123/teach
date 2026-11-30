import { AnswerShapeError, validateAnswer } from '@teach/verify';
import { m2Answers, m2Items, seedM2Course } from '@teach/db/seeds';
import { findServerItem, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { toClientItem, type ServerItem } from '@teach/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { displayOf, toCheckerAnswer } from './answer.ts';
import { rawAnswer } from './raw-answers.ts';

describe('from the answer inputs to the checker answers', () => {
	let database: TestDatabase;
	const items = new Map<string, ServerItem>();

	beforeAll(async () => {
		database = await createTestDatabase();
		const [owner] = await database.db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		const { itemIds } = await seedM2Course(database.db, owner!.id);
		for (const [index, id] of itemIds.entries()) {
			items.set(m2Items[index]!.key, (await findServerItem(database.db, id))!);
		}
	});
	afterAll(async () => {
		await database.drop();
	});

	it('turns the value of every input of the course into exactly the answer its checker reads', () => {
		for (const entry of m2Items) {
			const item = items.get(entry.key)!;
			for (const right of [true, false]) {
				const converted = toCheckerAnswer(item, rawAnswer(entry.key, right));
				const pair = m2Answers[entry.key]!;
				const want = right ? pair.right : pair.wrong;
				// A set is a list of elements, so the order is the one of the pair's list.
				expect(converted, entry.key).toEqual(want);
				expect(() => validateAnswer(item, converted), entry.key).not.toThrow();
			}
		}
	});

	it('reads the intervals that the editor writes: closed, open, half open and a union', () => {
		const item = items.get('interval-abs')!;
		const answer = (tree: unknown) => toCheckerAnswer(item, { latex: 'x', json: tree });
		expect(answer(['List', -3, 3])).toEqual([{ lo: -3, hi: 3, lo_closed: true, hi_closed: true }]);
		expect(answer(['Tuple', -3, 3])).toEqual([
			{ lo: -3, hi: 3, lo_closed: false, hi_closed: false }
		]);
		expect(answer(['Interval', -3, ['Open', 3]])).toEqual([
			{ lo: -3, hi: 3, lo_closed: true, hi_closed: false }
		]);
		expect(answer(['Union', ['List', 0, 1], ['Interval', ['Open', 2], 3]])).toHaveLength(2);
		expect(() => answer('x')).toThrow(AnswerShapeError);
	});

	it('refuses what is not of the shape of the input, and a formula that did not parse', () => {
		const math = items.get('number-integer')!;
		expect(() => toCheckerAnswer(math, { latex: '7', json: null })).toThrow(AnswerShapeError);
		expect(() => toCheckerAnswer(math, 7)).toThrow(AnswerShapeError);
		expect(() => toCheckerAnswer(math, { latex: 'x'.repeat(5000), json: 1 })).toThrow(
			AnswerShapeError
		);
		const choice = items.get('choice-derivative')!;
		expect(() => toCheckerAnswer(choice, ['a', 'b'])).toThrow(AnswerShapeError);
		expect(() => toCheckerAnswer(choice, 'a')).toThrow(AnswerShapeError);
		const ordering = items.get('ordering-sizes')!;
		expect(() => toCheckerAnswer(ordering, ['n1', 'n2'])).toThrow(AnswerShapeError);
		expect(() => toCheckerAnswer(ordering, ['n1', 'n1', 'n2'])).toThrow(AnswerShapeError);
		const gaps = items.get('gaps-determinant')!;
		expect(() => toCheckerAnswer(gaps, { det: '-2' })).toThrow(AnswerShapeError);
		const matrix = items.get('matrix-product')!;
		expect(() => toCheckerAnswer(matrix, { cells: [[{ latex: '1', json: 1 }], []] })).toThrow(
			AnswerShapeError
		);
		expect(() => toCheckerAnswer(items.get('code-square')!, ['x'])).toThrow(AnswerShapeError);
	});

	it('echoes what the person entered, with the options and pieces by their words', () => {
		const layout = (key: string) => toClientItem(items.get(key)!).layout;
		expect(displayOf(layout('choice-primes'), ['a', 'c'])).toEqual([
			{ kind: 'text', text: '$13$' },
			{ kind: 'text', text: '$17$' }
		]);
		expect(displayOf(layout('ordering-sizes'), ['n1', 'n2', 'n3'])[0]).toEqual({
			kind: 'text',
			text: '$\\frac{1}{3}$'
		});
		expect(displayOf(layout('code-square'), 'def f(): pass')).toEqual([
			{ kind: 'code', text: 'def f(): pass' }
		]);
		const steps = displayOf(layout('steps-equation'), {
			steps: [{ math: { latex: '2x=8' }, note: ' divide ' }]
		});
		expect(steps).toEqual([{ kind: 'math', latex: '2x=8', note: 'divide' }]);
	});
});
