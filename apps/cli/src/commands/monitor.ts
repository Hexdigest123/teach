import { existsSync, readFileSync } from 'node:fs';
import { queueDepth } from '@teach/db';
import { flag, text, type Command } from '../command';
import { describeError } from '../errors';
import { printable } from '../format';
import { lastDrill, newestBackupAge } from '../backup/core';
import { diskUse, evaluate, memoryFrom, type DiskUse, type Metrics } from '../monitor';

const reason = (error: unknown): string => printable(describeError(error));

export const monitor: Command = {
	path: ['monitor'],
	summary: 'Check health, disk, memory, queues and backups against the alert thresholds.',
	usage: '[--url <address>] [--json]',
	description: [
		'Looks at the database, Redis, the queues (waiting jobs, the age of the oldest, failures in the',
		'last hour), the disks of STORAGE_ROOT and BACKUP_DIR, the memory of the machine, the age of the',
		'newest backup and of the last passed restore drill, and judges each against the thresholds in',
		'docs/13. Prints one line for each and exits 1 when anything is past its threshold, so that a',
		'scheduled run can alert: deploy/monitor.sh does.',
		'',
		'With --url it also asks the address (the public site) for /health, which shows what an outside',
		'check would see: the proxy, the certificate and the web app together.'
	].join('\n'),
	options: {
		url: {
			type: 'string',
			value: 'address',
			description: 'The public address of the site, to ask for /health.'
		},
		json: { type: 'boolean', description: 'Print the findings as JSON.' }
	},
	positionals: [],
	env: ['DATABASE_URL', 'REDIS_URL'],
	async run(ctx, { values }) {
		const now = ctx.now();
		const metrics: Metrics = {
			database: { ok: true },
			redis: { ok: true },
			queues: undefined,
			disks: [],
			memory: undefined,
			backupAgeSeconds: undefined,
			drill: undefined,
			site: undefined
		};

		try {
			metrics.queues = await queueDepth(ctx.db(), now);
		} catch (error) {
			metrics.database = { ok: false, reason: reason(error) };
		}
		try {
			if ((await ctx.redis().ping()) !== 'PONG') throw new Error('unexpected answer');
		} catch (error) {
			metrics.redis = { ok: false, reason: reason(error) };
		}

		const paths = [ctx.processEnv.STORAGE_ROOT, ctx.processEnv.BACKUP_DIR].filter(
			(path): path is string => path !== undefined && path !== '' && existsSync(path)
		);
		const disks: DiskUse[] = [];
		for (const path of paths) {
			try {
				disks.push(diskUse(path));
			} catch {
				// A path that cannot be read is left out; the other checks stand.
			}
		}
		metrics.disks = disks;
		try {
			metrics.memory = memoryFrom(readFileSync('/proc/meminfo', 'utf8'));
		} catch {
			// Not Linux: no memory figure.
		}

		const backups = ctx.processEnv.BACKUP_DIR;
		if (backups !== undefined && backups !== '') {
			metrics.backupAgeSeconds = newestBackupAge(backups, now) ?? null;
			const drill = lastDrill(backups);
			metrics.drill =
				drill === undefined
					? null
					: {
							ok: drill.ok,
							ageDays: (now.getTime() - new Date(drill.at).getTime()) / 86_400_000
						};
		}

		const address = text(values, 'url');
		if (address !== undefined) {
			try {
				const response = await fetch(new URL('/health', address), {
					signal: AbortSignal.timeout(8_000),
					redirect: 'manual'
				});
				metrics.site = {
					ok: response.status === 200,
					detail: `/health answers ${response.status}`
				};
			} catch (error) {
				metrics.site = { ok: false, detail: `does not answer (${reason(error)})` };
			}
		}

		const findings = evaluate(metrics);
		if (flag(values, 'json')) {
			ctx.out(JSON.stringify(findings));
		} else {
			for (const finding of findings) {
				ctx.out(`${finding.ok ? 'ok   ' : 'ALERT'} ${finding.name}: ${finding.detail}`);
			}
		}
		return findings.every((finding) => finding.ok) ? 0 : 1;
	}
};
