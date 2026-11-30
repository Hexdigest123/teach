import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProvider, listProvidersWithKey } from '@teach/db';
import { Keyring } from '@teach/llm';
import { createHarness, type Harness } from './testing';

const entry = (version: number, fill: number) =>
	`${version}:${Buffer.alloc(32, fill).toString('base64')}`;
const oldKey = entry(1, 1);
const newKey = entry(2, 2);

let h: Harness;
beforeAll(async () => {
	h = await createHarness();
	const old = Keyring.fromEnv({ MASTER_KEY: oldKey });
	for (const label of ['one', 'two']) {
		const sealed = old.encrypt(`sk-${label}-${randomBytes(6).toString('hex')}`);
		await createProvider(h.db, {
			kind: 'mistral',
			label,
			baseUrl: 'http://127.0.0.1:1',
			apiKeyCiphertext: sealed.ciphertext,
			keyVersion: sealed.keyVersion
		});
	}
});
afterAll(() => h.cleanup());

describe('teach keys', () => {
	it('rotates the stored provider keys to the new master key, and says when the old one can go', async () => {
		const before = await h.run(['keys', 'status'], {
			env: { MASTER_KEY: newKey, MASTER_KEY_RETIRED: oldKey }
		});
		expect(before.status).toBe(0);
		expect(before.out).toContain('Current version: 2');
		expect(before.out).toContain('Versions that stored provider keys use: 1');
		expect(before.out).toContain('Run `teach keys rotate`');
		expect(before.out).not.toContain(newKey);

		// The old key is not configured: nothing can be read, nothing changes.
		const missing = await h.run(['keys', 'rotate', '--yes'], { env: { MASTER_KEY: newKey } });
		expect(missing.status).toBe(1);
		expect(missing.err).toContain('not in MASTER_KEY_RETIRED');
		expect((await h.run(['keys', 'status'], { env: { MASTER_KEY: newKey } })).status).toBe(1);

		const refused = await h.run(['keys', 'rotate'], {
			env: { MASTER_KEY: newKey, MASTER_KEY_RETIRED: oldKey }
		});
		expect(refused.status).toBe(1);

		const rotated = await h.run(['keys', 'rotate', '--yes'], {
			env: { MASTER_KEY: newKey, MASTER_KEY_RETIRED: oldKey }
		});
		expect(rotated.status).toBe(0);
		expect(rotated.out).toContain('Re-encrypted 2 provider keys with version 2.');

		const rows = await listProvidersWithKey(h.db);
		expect(rows.map((row) => row.keyVersion)).toEqual([2, 2]);
		const current = Keyring.fromEnv({ MASTER_KEY: newKey });
		for (const row of rows) expect(current.decrypt(row.apiKeyCiphertext, 2)).toMatch(/^sk-/);

		const after = await h.run(['keys', 'status'], {
			env: { MASTER_KEY: newKey, MASTER_KEY_RETIRED: oldKey }
		});
		expect(after.out).toContain('can be removed from MASTER_KEY_RETIRED');

		const again = await h.run(['keys', 'rotate', '--yes'], { env: { MASTER_KEY: newKey } });
		expect(again.out).toContain('Nothing to rotate');

		const audit = await h.database.pool.query(
			"select detail from audit_log where action = 'cli.keys.rotate'"
		);
		expect(audit.rows).toHaveLength(1);
		expect(JSON.stringify(audit.rows[0])).not.toContain(newKey);
	});

	it('generates a key one version above the current one', async () => {
		const first = await h.run(['keys', 'generate'], { env: { MASTER_KEY: undefined } });
		expect(first.out).toMatch(/^1:[A-Za-z0-9+/]{43}=\n$/);
		const next = await h.run(['keys', 'generate'], { env: { MASTER_KEY: newKey } });
		expect(next.out).toMatch(/^3:[A-Za-z0-9+/]{43}=\n$/);
		expect(() => Keyring.fromEnv({ MASTER_KEY: next.out.trim() })).not.toThrow();
	});
});
