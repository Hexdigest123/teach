import { describe, expect, it } from 'vitest';
import type { ParseStatus } from '@teach/core';
import type { JobStatus } from '@teach/db';
import { processingNotice } from './dashboard.ts';

const docs = (...statuses: ParseStatus[]) => statuses.map((parseStatus) => ({ parseStatus }));
const jobs = (...statuses: JobStatus[]) => statuses.map((status) => ({ status }));

describe('processingNotice', () => {
	it('says nothing while the course is at rest', () => {
		expect(processingNotice([], [])).toBeNull();
		expect(processingNotice(docs('parsed', 'failed'), jobs('succeeded', 'failed'))).toBeNull();
	});

	it('says nothing for files that were only uploaded', () => {
		expect(processingNotice(docs('uploaded', 'uploaded'), [])).toBeNull();
	});

	it('counts the files read of those sent on while files are read', () => {
		expect(
			processingNotice(
				docs('parsed', 'failed', 'parsing', 'queued', 'queued', 'uploaded'),
				jobs('running')
			)
		).toEqual({ kind: 'files', done: 2, total: 5 });
	});

	it('counts the open steps once every file is read', () => {
		expect(
			processingNotice(docs('parsed', 'parsed'), jobs('succeeded', 'running', 'queued', 'queued'))
		).toEqual({ kind: 'steps', open: 3 });
	});
});
