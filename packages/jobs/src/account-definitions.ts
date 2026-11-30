import { z } from 'zod';
import { defineJob } from './definition';

/**
 * Builds the archive of a person's data (ACC-6): the rows of every table of the plan as JSON and
 * their files, written to storage for the download. One job per export request.
 */
export const accountExportBuild = defineJob({
	kind: 'account.export',
	queue: 'schedule',
	entityType: 'account_export',
	input: z.object({ exportId: z.uuid() }),
	retry: { attempts: 3, delayMs: 30_000 }
});

/** Removes the archives that are past their time, and the files of failed requests. One run a day. */
export const accountExportSweep = defineJob({
	kind: 'account.export.sweep',
	queue: 'schedule',
	entityType: 'system',
	input: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
	retry: { attempts: 3, delayMs: 60_000 }
});
