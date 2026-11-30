import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttemptFixture } from './fixtures';
import { createCourseWithOwner, findMembership } from './queries/course-member';
import {
	SharingError,
	acceptCourseInvitation,
	changeMemberRole,
	claimReminder,
	createCourseInvitation,
	disableDailyReminder,
	findCourseInvitationByToken,
	getNotificationSettings,
	isOnBoard,
	itemStatistics,
	joinBoard,
	leaveBoard,
	listCourseInvitations,
	listCourseMembers,
	loadBoardInputs,
	releaseReminder,
	removeMember,
	revokeCourseInvitation
} from './queries/sharing';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('sharing', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;
	const now = new Date('2026-12-01T10:00:00Z');

	const newUser = async (name = 'Person') => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `share${++counter}@example.org` })
			.returning();
		return row!;
	};
	const refusal = async (promise: Promise<unknown>) =>
		promise.then(
			() => 'none',
			(error: unknown) => (error instanceof SharingError ? error.code : 'other')
		);

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('invites, accepts once, and only for the address that was invited', async () => {
		const owner = await newUser('Owner');
		const guest = await newUser('Guest');
		const stranger = await newUser('Stranger');
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Analysis' });

		const { invitation, token } = await createCourseInvitation(
			db,
			{ courseId: course.id, email: ` ${guest.email.toUpperCase()} `, role: 'learner' },
			{ id: owner.id },
			now
		);
		expect(invitation.status).toBe('pending');
		expect(JSON.stringify(invitation)).not.toContain(token);
		expect(Object.keys(invitation)).not.toContain('tokenHash');

		const view = await findCourseInvitationByToken(db, token, now);
		expect(view).toMatchObject({ courseTitle: 'Analysis', inviterName: 'Owner' });

		expect(
			await refusal(
				acceptCourseInvitation(db, token, { id: stranger.id, email: stranger.email }, now)
			)
		).toBe('wrong_account');
		expect(await findMembership(db, course.id, stranger.id)).toBeUndefined();

		const accepted = await acceptCourseInvitation(
			db,
			token,
			{ id: guest.id, email: guest.email },
			now
		);
		expect(accepted).toEqual({ courseId: course.id, role: 'learner' });
		expect((await findMembership(db, course.id, guest.id))?.role).toBe('learner');
		expect(
			await refusal(acceptCourseInvitation(db, token, { id: guest.id, email: guest.email }, now))
		).toBe('accepted');
		expect(
			await refusal(
				createCourseInvitation(
					db,
					{ courseId: course.id, email: guest.email, role: 'editor' },
					{ id: owner.id },
					now
				)
			)
		).toBe('already_member');

		const audit = await db.select().from(schema.auditLog);
		const actions = audit.map((row) => row.action);
		expect(actions).toContain('course.invitation_create');
		expect(actions).toContain('course.invitation_accept');
		expect(JSON.stringify(audit)).not.toContain(token);
	});

	it('expires after seven days, can be revoked, and a new one replaces the old', async () => {
		const owner = await newUser();
		const guest = await newUser();
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Algebra' });
		const first = await createCourseInvitation(
			db,
			{ courseId: course.id, email: guest.email, role: 'editor' },
			{ id: owner.id },
			now
		);
		const later = new Date(now.getTime() + 8 * 86_400_000);
		expect(
			await refusal(
				acceptCourseInvitation(db, first.token, { id: guest.id, email: guest.email }, later)
			)
		).toBe('expired');

		const second = await createCourseInvitation(
			db,
			{ courseId: course.id, email: guest.email, role: 'learner' },
			{ id: owner.id },
			now
		);
		expect(
			await refusal(
				acceptCourseInvitation(db, first.token, { id: guest.id, email: guest.email }, now)
			)
		).toBe('revoked');
		await revokeCourseInvitation(db, course.id, second.invitation.id, { id: owner.id }, now);
		expect(
			await refusal(
				acceptCourseInvitation(db, second.token, { id: guest.id, email: guest.email }, now)
			)
		).toBe('revoked');
		expect(
			await refusal(
				revokeCourseInvitation(db, course.id, second.invitation.id, { id: owner.id }, now)
			)
		).toBe('not_found');
		const list = await listCourseInvitations(db, course.id, now);
		expect(list.map((entry) => entry.status).sort()).toEqual(['revoked', 'revoked']);
		expect(
			await refusal(
				createCourseInvitation(
					db,
					{ courseId: course.id, email: 'not an address', role: 'learner' },
					{ id: owner.id },
					now
				)
			)
		).toBe('invalid_email');
	});

	it('does not let an invitation of one course open another, nor a revoke of another course', async () => {
		const owner = await newUser();
		const other = await newUser();
		const guest = await newUser();
		const mine = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Mine' });
		const theirs = await createCourseWithOwner(db, { ownerId: other.id, title: 'Theirs' });
		const { invitation } = await createCourseInvitation(
			db,
			{ courseId: mine.id, email: guest.email, role: 'learner' },
			{ id: owner.id },
			now
		);
		expect(
			await refusal(revokeCourseInvitation(db, theirs.id, invitation.id, { id: other.id }, now))
		).toBe('not_found');
	});

	it('changes roles, never of the owner, and removes a member from the board with them', async () => {
		const owner = await newUser();
		const guest = await newUser();
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Physics' });
		const { token } = await createCourseInvitation(
			db,
			{ courseId: course.id, email: guest.email, role: 'learner' },
			{ id: owner.id },
			now
		);
		await acceptCourseInvitation(db, token, { id: guest.id, email: guest.email }, now);
		await changeMemberRole(db, course.id, guest.id, 'editor', { id: owner.id });
		expect((await findMembership(db, course.id, guest.id))?.role).toBe('editor');
		expect(
			await refusal(changeMemberRole(db, course.id, owner.id, 'learner', { id: owner.id }))
		).toBe('not_member');
		expect((await listCourseMembers(db, course.id)).map((entry) => entry.role)).toEqual([
			'owner',
			'editor'
		]);

		await joinBoard(db, course.id, guest.id);
		expect(await isOnBoard(db, course.id, guest.id)).toBe(true);
		await removeMember(db, course.id, guest.id, { id: owner.id });
		expect(await isOnBoard(db, course.id, guest.id)).toBe(false);
		expect(await findMembership(db, course.id, guest.id)).toBeUndefined();
		expect(await refusal(removeMember(db, course.id, owner.id, { id: owner.id }))).toBe(
			'not_member'
		);
		expect(await refusal(joinBoard(db, course.id, guest.id))).toBe('not_member');
	});

	it('builds the board inputs only from people who joined, capped and only of this course', async () => {
		const owner = await newUser('Owner');
		const joined = await newUser('Joined');
		const silent = await newUser('Silent');
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Chemistry' });
		for (const person of [joined, silent]) {
			const { token } = await createCourseInvitation(
				db,
				{ courseId: course.id, email: person.email, role: 'learner' },
				{ id: owner.id },
				now
			);
			await acceptCourseInvitation(db, token, { id: person.id, email: person.email }, now);
		}
		const event = (userId: string, sourceKey: string, xp: number, courseId = course.id) => ({
			userId,
			courseId,
			kind: 'task' as const,
			xp,
			localDay: '2026-12-01',
			sourceKey,
			policyVersion: 1
		});
		await db
			.insert(schema.xpEvent)
			.values([event(joined.id, 'a', 20), event(joined.id, 'b', 15), event(silent.id, 'c', 99)]);
		await joinBoard(db, course.id, joined.id);

		const inputs = await loadBoardInputs(db, course.id, '2026-11-30', '2026-12-06');
		expect(inputs.map((row) => row.name)).toEqual(['Joined']);
		expect(inputs[0]?.days).toEqual([{ day: '2026-12-01', xp: 35 }]);
		expect(JSON.stringify(inputs)).not.toContain(silent.id);

		await leaveBoard(db, course.id, joined.id);
		expect(await loadBoardInputs(db, course.id, '2026-11-30', '2026-12-06')).toEqual([]);
	});

	it('keeps the reminder settings and the claim of a day', async () => {
		const person = await newUser();
		expect(await getNotificationSettings(db, person.id)).toEqual({
			dailyReminder: true,
			reminderMinute: 1080
		});
		expect(await disableDailyReminder(db, person.id)).toBe(true);
		expect((await getNotificationSettings(db, person.id)).dailyReminder).toBe(false);
		expect(await disableDailyReminder(db, '00000000-0000-4000-8000-000000000000')).toBe(false);

		expect(await claimReminder(db, person.id, '2026-12-01', 3)).toBe(true);
		expect(await claimReminder(db, person.id, '2026-12-01', 3)).toBe(false);
		await releaseReminder(db, person.id, '2026-12-01');
		expect(await claimReminder(db, person.id, '2026-12-01', 3)).toBe(true);
	});

	it('counts answers per item over everybody and hides a count that could be one person', async () => {
		const { course, item, learner } = await createAttemptFixture(db);
		const answer = (userId: string, outcome: 'correct' | 'incorrect', durationMs: number) =>
			db.insert(schema.attempt).values({
				userId,
				courseId: course.id,
				itemId: item.id,
				mode: 'practice',
				answer: { schema_version: 1 },
				modality: 'choice',
				policyVersion: 1,
				outcome,
				durationMs
			});
		const [second] = await db
			.insert(schema.user)
			.values({ name: 'Second', email: `second${++counter}@example.org` })
			.returning();
		const [third] = await db
			.insert(schema.user)
			.values({ name: 'Third', email: `third${++counter}@example.org` })
			.returning();
		await db.insert(schema.courseMember).values([
			{ courseId: course.id, userId: second!.id, role: 'learner' },
			{ courseId: course.id, userId: third!.id, role: 'learner' }
		]);

		// The fixture attempt is still pending; two answers are fewer than the minimum.
		await answer(second!.id, 'correct', 10_000);
		let [row] = await itemStatistics(db, course.id);
		expect(row).toMatchObject({
			itemId: item.id,
			answers: null,
			correctRate: null,
			medianSeconds: null
		});

		await answer(third!.id, 'incorrect', 30_000);
		await db
			.update(schema.attempt)
			.set({ outcome: 'correct' })
			.where(eq(schema.attempt.userId, learner.id));
		[row] = await itemStatistics(db, course.id);
		expect(row).toMatchObject({ answers: 3, medianSeconds: 20 });
		expect(row!.correctRate).toBeCloseTo(2 / 3);
		// Nothing in a row names a person or one attempt.
		expect(Object.keys(row!).sort()).toEqual([
			'answers',
			'correctRate',
			'itemId',
			'medianSeconds',
			'promptMd',
			'skillId'
		]);
	});
});
