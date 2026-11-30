import { statfsSync } from 'node:fs';
import type { QueueDepth } from '@teach/db';

/**
 * The alert thresholds of docs/13. A value past one of them is an alert, and `teach monitor` exits 1.
 * They are in one place so that the documentation and the check cannot drift apart.
 */
export const thresholds = {
	/** Share of a disk in use, in percent. */
	diskUsedPercent: 85,
	/** Share of the memory that is available, in percent, below which it is an alert. */
	memoryAvailablePercent: 10,
	/** How long the oldest waiting job may have waited, in seconds. */
	queueOldestWaitSeconds: 600,
	/** How many jobs may wait in one queue. */
	queueWaiting: 500,
	/** Share of failed jobs in the last hour, once at least `failureRateMinimum` ended. */
	failureRate: 0.25,
	failureRateMinimum: 8,
	/** The age of the newest backup, in seconds: a day and a half. */
	backupAgeSeconds: 36 * 3_600,
	/** The age of the last passed restore drill, in days: twice a year, with some slack. */
	drillAgeDays: 200
} as const;

export type Thresholds = typeof thresholds;

export interface DiskUse {
	path: string;
	usedPercent: number;
	freeBytes: number;
}

export interface Metrics {
	database: { ok: boolean; reason?: string };
	redis: { ok: boolean; reason?: string };
	/** Undefined when the database could not be asked. */
	queues: QueueDepth[] | undefined;
	disks: DiskUse[];
	memory: { availableBytes: number; totalBytes: number } | undefined;
	/** Seconds since the newest backup; null when there is none; undefined when no backup directory is set. */
	backupAgeSeconds: number | null | undefined;
	/** The last restore drill, null when none ran; undefined when no backup directory is set. */
	drill: { ageDays: number; ok: boolean } | null | undefined;
	/** The answer of the public address, when it was asked. */
	site: { ok: boolean; detail: string } | undefined;
}

export interface Finding {
	name: string;
	ok: boolean;
	detail: string;
}

const gigabytes = (bytes: number): string => `${(bytes / 1_073_741_824).toFixed(1)} GB`;
const minutes = (seconds: number): string => `${Math.round(seconds / 60)} min`;

/** Judges the metrics against the thresholds. Pure: one finding per thing that is looked at. */
export function evaluate(metrics: Metrics, limits: Thresholds = thresholds): Finding[] {
	const findings: Finding[] = [];
	const dependency = (name: string, state: { ok: boolean; reason?: string }) =>
		findings.push({
			name,
			ok: state.ok,
			detail: state.ok ? 'answers' : `does not answer (${state.reason ?? 'no reason given'})`
		});
	dependency('Database', metrics.database);
	dependency('Redis', metrics.redis);
	if (metrics.site !== undefined) {
		findings.push({ name: 'Site', ...metrics.site });
	}

	if (metrics.queues === undefined) {
		findings.push({ name: 'Queues', ok: false, detail: 'unknown: the database cannot be asked' });
	} else if (metrics.queues.length === 0) {
		findings.push({ name: 'Queues', ok: true, detail: 'no jobs waiting or recent' });
	}
	for (const queue of metrics.queues ?? []) {
		const wait = queue.oldestQueuedSeconds ?? 0;
		const ended = queue.failedLastHour + queue.succeededLastHour;
		const rate = ended === 0 ? 0 : queue.failedLastHour / ended;
		const problems: string[] = [];
		if (wait > limits.queueOldestWaitSeconds) problems.push(`oldest job waits ${minutes(wait)}`);
		if (queue.queued > limits.queueWaiting) problems.push(`${queue.queued} jobs wait`);
		if (ended >= limits.failureRateMinimum && rate >= limits.failureRate) {
			problems.push(`${queue.failedLastHour} of ${ended} jobs failed in the last hour`);
		}
		findings.push({
			name: `Queue ${queue.queue}`,
			ok: problems.length === 0,
			detail:
				problems.length === 0
					? `${queue.queued} waiting, ${queue.running} running, ${queue.failedLastHour} failed and ${queue.succeededLastHour} succeeded in the last hour`
					: problems.join('; ')
		});
	}

	for (const disk of metrics.disks) {
		findings.push({
			name: `Disk ${disk.path}`,
			ok: disk.usedPercent < limits.diskUsedPercent,
			detail: `${disk.usedPercent.toFixed(0)} percent used, ${gigabytes(disk.freeBytes)} free`
		});
	}

	if (metrics.memory !== undefined) {
		const available = (metrics.memory.availableBytes / metrics.memory.totalBytes) * 100;
		findings.push({
			name: 'Memory',
			ok: available >= limits.memoryAvailablePercent,
			detail: `${available.toFixed(0)} percent available of ${gigabytes(metrics.memory.totalBytes)}`
		});
	}

	if (metrics.backupAgeSeconds !== undefined) {
		const age = metrics.backupAgeSeconds;
		findings.push(
			age === null
				? { name: 'Backup', ok: false, detail: 'there is no backup' }
				: {
						name: 'Backup',
						ok: age <= limits.backupAgeSeconds,
						detail: `the newest is ${(age / 3_600).toFixed(1)} hours old`
					}
		);
	}
	if (metrics.drill !== undefined) {
		const drill = metrics.drill;
		findings.push(
			drill === null
				? { name: 'Restore drill', ok: false, detail: 'none has run' }
				: {
						name: 'Restore drill',
						ok: drill.ok && drill.ageDays <= limits.drillAgeDays,
						detail: `${drill.ok ? 'passed' : 'FAILED'} ${Math.floor(drill.ageDays)} days ago`
					}
		);
	}
	return findings;
}

/** The share of the disk that holds `path` that is in use, and what is free. */
export function diskUse(path: string): DiskUse {
	const stat = statfsSync(path);
	const total = stat.blocks * stat.bsize;
	const free = stat.bavail * stat.bsize;
	// Used as `df` shows it: of what a normal user can use, which leaves out the reserve.
	const used = total - stat.bfree * stat.bsize;
	return {
		path,
		usedPercent: used + free === 0 ? 0 : (used / (used + free)) * 100,
		freeBytes: free
	};
}

/** The memory figures of the text of /proc/meminfo; undefined when it has none. */
export function memoryFrom(meminfo: string): Metrics['memory'] {
	const kilobytes = (key: string): number | undefined => {
		const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(meminfo);
		return match === null ? undefined : Number(match[1]) * 1_024;
	};
	const total = kilobytes('MemTotal');
	const available = kilobytes('MemAvailable');
	return total === undefined || available === undefined || total === 0
		? undefined
		: { totalBytes: total, availableBytes: available };
}
