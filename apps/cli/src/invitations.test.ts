import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	acceptInvitation,
	createInvitation,
	findInvitationByToken,
	revokeInvitation
} from '@teach/db';
import { createHarness, uniqueEmail, type Harness } from './testing';

const DAY = 24 * 60 * 60 * 1000;

describe('teach invitations', () => {
	let h: Harness;
	let pending: { email: string; token: string };
	let accepted: string;
	let revoked: string;
	let expired: string;
	let inviter: string;

	beforeAll(async () => {
		h = await createHarness();
		const now = new Date();
		const admin = await h.person({ role: 'admin', name: 'Inviting Admin' });
		inviter = admin.email;

		pending = { email: uniqueEmail('pending'), token: '' };
		pending.token = (
			await createInvitation(h.db, { email: pending.email, role: 'member' }, { id: admin.id }, now)
		).token;

		accepted = uniqueEmail('accepted');
		const { token } = await createInvitation(
			h.db,
			{ email: accepted, role: 'member' },
			{ id: null },
			now
		);
		await acceptInvitation(h.db, token, now, { name: 'Accepted' });

		revoked = uniqueEmail('revoked');
		const second = await createInvitation(
			h.db,
			{ email: revoked, role: 'admin' },
			{ id: null },
			now
		);
		await revokeInvitation(h.db, second.invitation.id, { id: null }, now);

		expired = uniqueEmail('expired');
		await createInvitation(
			h.db,
			{ email: expired, role: 'member' },
			{ id: null },
			new Date(now.getTime() - 8 * DAY)
		);
	});
	afterAll(() => h.cleanup());

	describe('list', () => {
		const lines = (out: string) => out.trimEnd().split('\n');

		it('lists every invitation with its state, newest first', async () => {
			const { status, out } = await h.run(['invitations', 'list']);
			expect(status).toBe(0);
			const [header, ...rows] = lines(out);
			expect(header).toMatch(
				/^EMAIL\s+ROLE\s+STATE\s+CREATED \(UTC\)\s+EXPIRES \(UTC\)\s+INVITED BY$/
			);
			expect(rows).toHaveLength(5);
			const state = (email: string) => rows.find((row) => row.startsWith(email))?.split(/\s+/)[2];
			expect(state(pending.email)).toBe('pending');
			expect(state(accepted)).toBe('accepted');
			expect(state(revoked)).toBe('revoked');
			expect(state(expired)).toBe('expired');
			expect(rows.find((row) => row.startsWith(pending.email))).toContain(inviter);
		});

		it('shows only the invitations in a state, and limits the number', async () => {
			for (const [state, email] of [
				['pending', pending.email],
				['accepted', accepted],
				['revoked', revoked],
				['expired', expired]
			] as const) {
				const { out } = await h.run(['invitations', 'list', '--state', state]);
				expect(out, state).toContain(email);
				expect(lines(out).length, state).toBeGreaterThanOrEqual(2);
				for (const other of [pending.email, accepted, revoked, expired].filter(
					(e) => e !== email
				)) {
					expect(out, `${state} without ${other}`).not.toContain(other);
				}
			}
			const limited = await h.run(['invitations', 'list', '--limit', '2']);
			expect(lines(limited.out)).toHaveLength(3);
			expect(limited.err).toContain('Use --limit to see more');
		});

		it('never shows a token or a hash of one', async () => {
			const { out, err } = await h.run(['invitations', 'list']);
			expect(out + err).not.toContain(pending.token);
			const { token_hash: hash } = (
				await h.database.pool.query<{ token_hash: string }>(
					'select token_hash from invitation where email = $1',
					[pending.email]
				)
			).rows[0] ?? { token_hash: '' };
			expect(hash).not.toBe('');
			expect(out + err).not.toContain(hash);
		});

		it('is a usage error for a state or a limit that does not exist', async () => {
			for (const argv of [
				['invitations', 'list', '--state', 'lost'],
				['invitations', 'list', '--limit', '0']
			]) {
				expect((await h.run(argv)).status, argv.join(' ')).toBe(2);
			}
		});

		it('says so when nothing matches', async () => {
			const empty = await createHarness();
			try {
				const { status, out } = await empty.run(['invitations', 'list']);
				expect(status).toBe(0);
				expect(out).toBe('No invitations match.\n');
			} finally {
				await empty.cleanup();
			}
		});
	});

	describe('revoke', () => {
		const rows = async (action: string) =>
			(
				await h.database.pool.query<{
					actor_id: string | null;
					entity_type: string;
					entity_id: string;
					detail: Record<string, unknown>;
				}>('select actor_id, entity_type, entity_id, detail from audit_log where action = $1', [
					action
				])
			).rows;

		it('revokes the pending invitation, so that its link stops working, and audits it', async () => {
			const email = uniqueEmail('to.revoke');
			const { token, invitation } = await createInvitation(
				h.db,
				{ email, role: 'admin' },
				{ id: null },
				new Date()
			);
			expect((await findInvitationByToken(h.db, token, new Date()))?.status).toBe('pending');

			const { status, out, err } = await h.run(['invitations', 'revoke', email, '--yes']);

			expect(status).toBe(0);
			expect(err).toContain(`revoke the admin invitation for ${email}`);
			expect(out).toBe(`Revoked the invitation for ${email}.\n`);
			expect((await findInvitationByToken(h.db, token, new Date()))?.status).toBe('revoked');
			const entry = (await rows('cli.invitation.revoke')).find(
				(row) => row.entity_id === invitation.id
			);
			expect(entry).toMatchObject({
				actor_id: null,
				entity_type: 'invitation',
				detail: { via: 'cli', operator: 'test-operator', role: 'admin' }
			});
			expect(JSON.stringify(await rows('cli.invitation.revoke'))).not.toContain(token);
		});

		it('says so when there is nothing to revoke, and changes nothing', async () => {
			const before = (await rows('cli.invitation.revoke')).length;
			for (const email of [accepted, revoked, expired, uniqueEmail('unknown')]) {
				const { status, err } = await h.run(['invitations', 'revoke', email, '--yes']);
				expect(status, email).toBe(1);
				expect(err).toContain('There is no pending invitation for');
			}
			expect((await rows('cli.invitation.revoke')).length).toBe(before);
		});

		it('changes nothing without a confirmation', async () => {
			const email = uniqueEmail('unconfirmed');
			const { token } = await createInvitation(
				h.db,
				{ email, role: 'member' },
				{ id: null },
				new Date()
			);
			const unconfirmed = await h.run(['invitations', 'revoke', email]);
			expect(unconfirmed.status).toBe(1);
			const declined = await h.run(['invitations', 'revoke', email], {
				interactive: true,
				answers: ['']
			});
			expect(declined.status).toBe(1);
			expect((await findInvitationByToken(h.db, token, new Date()))?.status).toBe('pending');
		});

		it('is a usage error without an address, and for something that is not one', async () => {
			expect((await h.run(['invitations', 'revoke', '--yes'])).status).toBe(2);
			expect((await h.run(['invitations', 'revoke', 'nonsense', '--yes'])).status).toBe(2);
		});
	});
});
