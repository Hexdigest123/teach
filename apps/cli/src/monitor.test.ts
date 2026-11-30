import { describe, expect, it } from 'vitest';
import { diskUse, evaluate, memoryFrom, thresholds, type Metrics } from './monitor';

const healthy: Metrics = {
	database: { ok: true },
	redis: { ok: true },
	queues: [
		{
			queue: 'ingest',
			queued: 3,
			running: 1,
			oldestQueuedSeconds: 30,
			failedLastHour: 1,
			succeededLastHour: 40
		}
	],
	disks: [{ path: '/data', usedPercent: 40, freeBytes: 60e9 }],
	memory: { availableBytes: 4e9, totalBytes: 8e9 },
	backupAgeSeconds: 3_600 * 5,
	drill: { ageDays: 20, ok: true },
	site: undefined
};

const problems = (metrics: Metrics) => evaluate(metrics).filter((finding) => !finding.ok);

describe('evaluate', () => {
	it('finds nothing wrong with a healthy instance', () => {
		expect(problems(healthy)).toEqual([]);
		expect(evaluate(healthy).map((finding) => finding.name)).toEqual([
			'Database',
			'Redis',
			'Queue ingest',
			'Disk /data',
			'Memory',
			'Backup',
			'Restore drill'
		]);
	});

	it('alerts for each threshold, at the line and not before it', () => {
		const at = (change: Partial<Metrics>) => problems({ ...healthy, ...change }).map((p) => p.name);
		expect(at({ database: { ok: false, reason: 'ECONNREFUSED' } })).toEqual(['Database']);
		expect(at({ redis: { ok: false } })).toEqual(['Redis']);
		expect(
			at({ disks: [{ path: '/d', usedPercent: thresholds.diskUsedPercent - 0.1, freeBytes: 1 }] })
		).toEqual([]);
		expect(
			at({ disks: [{ path: '/d', usedPercent: thresholds.diskUsedPercent, freeBytes: 1 }] })
		).toEqual(['Disk /d']);
		expect(at({ memory: { availableBytes: 0.09e9, totalBytes: 1e9 } })).toEqual(['Memory']);
		expect(at({ memory: { availableBytes: 0.1e9, totalBytes: 1e9 } })).toEqual([]);
		expect(at({ backupAgeSeconds: thresholds.backupAgeSeconds })).toEqual([]);
		expect(at({ backupAgeSeconds: thresholds.backupAgeSeconds + 1 })).toEqual(['Backup']);
		expect(at({ backupAgeSeconds: null })).toEqual(['Backup']);
		expect(at({ drill: { ageDays: 201, ok: true } })).toEqual(['Restore drill']);
		expect(at({ drill: { ageDays: 1, ok: false } })).toEqual(['Restore drill']);
		expect(at({ drill: null })).toEqual(['Restore drill']);
	});

	it('alerts for queues: a long wait, a long line, and a rate of failures that is not noise', () => {
		const queue = (change: object) => ({ ...healthy.queues![0]!, ...change });
		const names = (change: object) =>
			problems({ ...healthy, queues: [queue(change)] }).map((p) => p.name);
		expect(names({ oldestQueuedSeconds: 601 })).toEqual(['Queue ingest']);
		expect(names({ oldestQueuedSeconds: 600 })).toEqual([]);
		expect(names({ queued: 501 })).toEqual(['Queue ingest']);
		// Two failures of two are noise; eight of ten are not.
		expect(names({ failedLastHour: 2, succeededLastHour: 0 })).toEqual([]);
		expect(names({ failedLastHour: 8, succeededLastHour: 2 })).toEqual(['Queue ingest']);
		expect(names({ failedLastHour: 2, succeededLastHour: 6 })).toEqual(['Queue ingest']);
		expect(names({ failedLastHour: 1, succeededLastHour: 7 })).toEqual([]);
	});

	it('does not claim the queues are fine when the database cannot be asked', () => {
		const found = problems({ ...healthy, database: { ok: false }, queues: undefined });
		expect(found.map((p) => p.name)).toEqual(['Database', 'Queues']);
	});

	it('leaves out what is not configured', () => {
		const names = evaluate({ ...healthy, backupAgeSeconds: undefined, drill: undefined }).map(
			(f) => f.name
		);
		expect(names).not.toContain('Backup');
		expect(names).not.toContain('Restore drill');
	});
});

describe('host figures', () => {
	it('reads /proc/meminfo', () => {
		expect(
			memoryFrom('MemTotal:       8000000 kB\nMemFree: 1 kB\nMemAvailable:   2000000 kB\n')
		).toEqual({
			totalBytes: 8_000_000 * 1_024,
			availableBytes: 2_000_000 * 1_024
		});
		expect(memoryFrom('nothing')).toBeUndefined();
	});

	it('reads a real disk', () => {
		const use = diskUse('/tmp');
		expect(use.usedPercent).toBeGreaterThanOrEqual(0);
		expect(use.usedPercent).toBeLessThanOrEqual(100);
		expect(use.freeBytes).toBeGreaterThan(0);
	});
});
