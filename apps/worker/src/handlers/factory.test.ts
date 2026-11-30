import { createCourseWithOwner, user } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { ModelFailure } from '@teach/factory';
import { UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobContext } from '../handler';
import { createFactoryHandlers, translate, type FactoryRuntime } from './factory';

let database: TestDatabase;
let courseId: string;

beforeAll(async () => {
	database = await createTestDatabase();
	const [owner] = await database.db
		.insert(user)
		.values({ name: 'Owner', email: 'factory-handler@example.org' })
		.returning();
	courseId = (await createCourseWithOwner(database.db, { ownerId: owner!.id, title: 'Course' })).id;
});

afterAll(async () => {
	await database?.drop();
});

describe('the factory handlers', () => {
	it('end a job at once when a budget is reached or a slot is not set up, and let the queue retry the rest', () => {
		expect(translate(new ModelFailure('budget', 'budget_reached', 'x'))).toBeInstanceOf(
			UnrecoverableError
		);
		expect(translate(new ModelFailure('config', 'slot_unconfigured', 'x'))).toBeInstanceOf(
			UnrecoverableError
		);
		const transient = new ModelFailure('transient', 'timeout', 'x');
		expect(translate(transient)).toBe(transient);
		const other = new Error('a service did not answer');
		expect(translate(other)).toBe(other);
	});

	const runtime = (): FactoryRuntime & { forDb: ReturnType<typeof vi.fn> } => ({
		forDb: vi.fn(() => ({
			gateway: {} as never,
			enqueue: () => Promise.resolve({ outcome: 'queued' as const })
		})),
		ports: () => ({}) as never
	});
	const context = <Input>(input: Input): JobContext<Input> & { commits: number } => {
		const made = {
			commits: 0,
			run: { id: '0197a0a0-0000-7000-8000-00000000000b', userId: null } as never,
			input,
			attempt: 1,
			db: database.db,
			progress: () => Promise.resolve(),
			commit() {
				made.commits += 1;
				return Promise.resolve(true);
			}
		};
		return made;
	};

	it('finish without a model call for a course that is gone', async () => {
		const rt = runtime();
		const handlers = createFactoryHandlers(rt);
		const job = context({
			courseId: '0197a0a0-0000-7000-8000-0000000000aa',
			skillSetHash: 'a'.repeat(64)
		});
		await handlers['factory.course'](job);
		expect(job.commits).toBe(1);
		expect(rt.forDb).not.toHaveBeenCalled();
	});

	it('go through the skills of a course and commit once, also when there are none', async () => {
		const rt = runtime();
		const handlers = createFactoryHandlers(rt);
		const job = context({ courseId, skillSetHash: 'b'.repeat(64) });
		await handlers['factory.course'](job);
		expect(job.commits).toBe(1);
		expect(rt.forDb).toHaveBeenCalledTimes(1);
	});
});
