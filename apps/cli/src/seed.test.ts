import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listCoursesOwnedBy } from '@teach/db';
import { createHarness, type Harness } from './testing';

describe('teach seed m2-course', () => {
	let h: Harness;
	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	it('creates the course for an account, and refuses a second one for the same account', async () => {
		const owner = await h.person({ name: 'Course Owner' });
		const first = await h.run(['seed', 'm2-course', '--owner', owner.email]);
		expect(first.status).toBe(0);
		expect(first.out).toMatch(/Created "Fundamentals check" with 21 tasks\./);
		expect(first.out).toMatch(/\/courses\/[0-9a-f-]{36}\/study/);
		expect(await listCoursesOwnedBy(h.db, owner.id)).toHaveLength(1);

		const second = await h.run(['seed', 'm2-course', '--owner', owner.email]);
		expect(second.status).toBe(1);
		expect(await listCoursesOwnedBy(h.db, owner.id)).toHaveLength(1);
	});

	it('needs an owner that has an account', async () => {
		expect((await h.run(['seed', 'm2-course'])).status).toBe(2);
		expect((await h.run(['seed', 'm2-course', '--owner', 'nobody@example.org'])).status).toBe(1);
	});
});
