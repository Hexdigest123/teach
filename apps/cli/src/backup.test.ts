import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableCounts } from './backup/core';
import { createHarness, type Harness } from './testing';

// The one integration test of the production package: a backup of a real database and real files, and the
// restore drill that proves it, on scratch databases of the development server.

const scratch = mkdtempSync(join(tmpdir(), 'teach-backup-'));
const backups = join(scratch, 'backups');
const storage = join(scratch, 'storage');
const passphrase = 'drill passphrase, long enough';
const names = { first: new Date('2026-11-30T02:00:00Z'), second: new Date('2026-11-30T03:00:00Z') };
const backupName = (date: Date) => `teach-${date.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;

let source: Harness;
beforeAll(async () => {
	source = await createHarness();
	for (let index = 0; index < 5; index++) await source.person();
	mkdirSync(join(storage, 'courses', 'one'), { recursive: true });
	writeFileSync(join(storage, 'courses', 'one', 'a.pdf'), 'first file '.repeat(500));
	writeFileSync(join(storage, 'b.txt'), 'second file');
});
afterAll(async () => {
	await source.cleanup();
	rmSync(scratch, { recursive: true, force: true });
});

const env = { BACKUP_PASSPHRASE: passphrase, BACKUP_DIR: backups, STORAGE_ROOT: storage };

async function scratchDatabases(): Promise<string[]> {
	const result = await source.database.pool.query<{ datname: string }>(
		"select datname from pg_database where datname like 'teach_drill\\_%'"
	);
	return result.rows.map((row) => row.datname);
}

describe('teach backup', () => {
	it('backs up, encrypted, and the drill restores it into a scratch database with the same rows', async () => {
		const made = await source.run(['backup', 'create'], { env, now: names.first });
		expect(made.err).toBe('');
		expect(made.status).toBe(0);
		expect(made.out).toMatch(
			/Backup teach-20261130T020000Z: \d+ tables, \d+ rows, 2 files, encrypted\./
		);

		const directory = join(backups, backupName(names.first));
		expect(readdirSync(directory).sort()).toEqual([
			'database.dump.enc',
			'files.tar.gz.enc',
			'manifest.json'
		]);
		expect(readFileSync(join(directory, 'database.dump.enc')).subarray(0, 8).toString()).toBe(
			'TEACHBK1'
		);
		expect(statSync(join(directory, 'database.dump.enc')).mode & 0o777).toBe(0o600);
		expect(statSync(directory).mode & 0o777).toBe(0o700);
		expect(readdirSync(backups).filter((name) => name.startsWith('.'))).toEqual([]);

		// People keep working after the backup; the drill compares with the backup, not with the present.
		await source.person();

		const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')) as {
			database: { tables: Record<string, number> };
		};
		const before = manifest.database.tables['public.user'] as number;
		expect(before).toBe(5);

		const drill = await source.run(['backup', 'drill'], { env, now: names.second });
		expect(drill.err).toBe('');
		expect(drill.out).toMatch(
			/Drill of teach-20261130T020000Z: \d+ tables and \d+ rows restored, 2 files\./
		);
		expect(drill.out).toContain('The restore matches the backup.');
		expect(drill.status).toBe(0);
		expect(await scratchDatabases()).toEqual([]);
		expect(
			readdirSync(backups).filter((name) => name.startsWith('.') && name !== '.last-drill.json')
		).toEqual([]);

		const list = await source.run(['backup', 'list'], { env });
		expect(list.out).toContain('teach-20261130T020000Z');
		expect(list.out).toContain('encrypted');
	});

	it('fails the drill when the restored rows differ from the manifest, and cleans up', async () => {
		const directory = join(backups, backupName(names.first));
		const path = join(directory, 'manifest.json');
		const original = readFileSync(path, 'utf8');
		const manifest = JSON.parse(original) as { database: { tables: Record<string, number> } };
		manifest.database.tables['public.user'] = 99;
		writeFileSync(path, JSON.stringify(manifest));
		try {
			const drill = await source.run(['backup', 'drill'], { env });
			expect(drill.status).toBe(1);
			expect(drill.out).toContain('DIFFERENT public.user: backup 99, restored 5');
			expect(drill.err).toContain('does not match the backup');
			expect(await scratchDatabases()).toEqual([]);
		} finally {
			writeFileSync(path, original);
		}
	});

	it('refuses a damaged file, a wrong passphrase and a missing passphrase, before loading anything', async () => {
		const file = join(backups, backupName(names.first), 'database.dump.enc');
		const original = readFileSync(file);
		const damaged = Buffer.from(original);
		damaged[200] = (damaged[200] ?? 0) ^ 1;
		writeFileSync(file, damaged);
		try {
			const drill = await source.run(['backup', 'drill'], { env });
			expect(drill.status).toBe(1);
			expect(drill.err).toContain('checksum does not match');
		} finally {
			writeFileSync(file, original);
		}

		const wrong = await source.run(['backup', 'drill'], {
			env: { ...env, BACKUP_PASSPHRASE: 'another passphrase, long too' }
		});
		expect(wrong.status).toBe(1);
		expect(wrong.err).toContain('cannot be decrypted');

		const none = await source.run(['backup', 'create'], {
			env: { ...env, BACKUP_PASSPHRASE: undefined },
			now: names.second
		});
		expect(none.status).toBe(1);
		expect(none.err).toContain('no backup passphrase');
		expect(await scratchDatabases()).toEqual([]);
	});

	it('restores onto a second, empty database and an empty directory, and refuses anything else', async () => {
		const target = await createHarness({ migrate: false });
		const targetFiles = join(scratch, 'restored-files');
		try {
			const refused = await source.run(['backup', 'restore', backupName(names.first), '--yes'], {
				env: { ...env, STORAGE_ROOT: join(scratch, 'elsewhere') }
			});
			expect(refused.status).toBe(1);
			expect(refused.err).toContain('not empty');

			const restored = await target.run(['backup', 'restore', backupName(names.first), '--yes'], {
				env: { ...env, STORAGE_ROOT: targetFiles }
			});
			expect(restored.err).toContain('load teach-20261130T020000Z');
			expect(restored.status).toBe(0);
			expect(restored.out).toContain('Every table has the rows of the backup.');

			const counts = await tableCounts(target.database.pool);
			expect(counts['public.user']).toBe(5);
			expect(readFileSync(join(targetFiles, 'b.txt'), 'utf8')).toBe('second file');
			expect(readFileSync(join(targetFiles, 'courses', 'one', 'a.pdf'), 'utf8')).toBe(
				'first file '.repeat(500)
			);

			// The same again is refused: the database now has tables.
			const again = await target.run(['backup', 'restore', backupName(names.first), '--yes'], {
				env: { ...env, STORAGE_ROOT: join(scratch, 'more-files') }
			});
			expect(again.status).toBe(1);
			expect(again.err).toContain('not empty');
		} finally {
			await target.cleanup();
		}
	});

	it('removes the backups past the retention and nothing else', async () => {
		writeFileSync(join(backups, 'notes.txt'), 'keep me');
		const pruned = await source.run(
			['backup', 'prune', '--keep-daily', '1', '--keep-weekly', '1', '--yes'],
			{
				env
			}
		);
		expect(pruned.status).toBe(0);
		expect(pruned.out).toBe('Nothing to remove.\n');

		const second = await source.run(['backup', 'create', '--no-prune'], { env, now: names.second });
		expect(second.status).toBe(0);
		const prune = await source.run(
			['backup', 'prune', '--keep-daily', '1', '--keep-weekly', '1', '--yes'],
			{ env }
		);
		expect(prune.out).toContain('Removed 1 backups.');
		expect(readdirSync(backups).filter((name) => name.startsWith('teach-'))).toEqual([
			backupName(names.second)
		]);
		expect(readFileSync(join(backups, 'notes.txt'), 'utf8')).toBe('keep me');
	});
});
