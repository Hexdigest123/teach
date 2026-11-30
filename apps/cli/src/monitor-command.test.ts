import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './testing';

const scratch = mkdtempSync(join(tmpdir(), 'teach-monitor-'));
let h: Harness;
beforeAll(async () => {
	h = await createHarness();
});
afterAll(async () => {
	await h.cleanup();
	rmSync(scratch, { recursive: true, force: true });
});

describe('teach monitor', () => {
	it('exits 0 when nothing is past a threshold, and 1 with an alert line when a backup is missing or old', async () => {
		const quiet = await h.run(['monitor'], { env: { STORAGE_ROOT: scratch } });
		expect(quiet.out).toContain('ok    Database: answers');
		expect(quiet.out).toContain('ok    Redis: answers');
		expect(quiet.out).toMatch(/ok    Disk .*: \d+ percent used/);
		expect(quiet.status).toBe(0);

		const none = await h.run(['monitor'], { env: { BACKUP_DIR: scratch } });
		expect(none.out).toContain('ALERT Backup: there is no backup');
		expect(none.out).toContain('ALERT Restore drill: none has run');
		expect(none.status).toBe(1);

		const json = await h.run(['monitor', '--json'], { env: { BACKUP_DIR: scratch } });
		const findings = JSON.parse(json.out) as { name: string; ok: boolean }[];
		expect(findings.filter((finding) => !finding.ok).map((finding) => finding.name)).toEqual([
			'Backup',
			'Restore drill'
		]);
	});

	it('reports a database that cannot be asked, and a site that does not answer', async () => {
		const down = await h.run(['monitor', '--url', 'http://127.0.0.1:9'], {
			services: {
				db: () => {
					throw new Error('no connection');
				}
			}
		});
		expect(down.status).toBe(1);
		expect(down.out).toContain('ALERT Database: does not answer');
		expect(down.out).toContain('ALERT Queues: unknown');
		expect(down.out).toContain('ALERT Site: does not answer');
	});
});
