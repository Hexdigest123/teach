import { describe, expect, it } from 'vitest';
import { applyJobEvent, watchCourse, type EventSourceLike } from './live.ts';
import { formatCost, isBusy, stagesOf, type JobLite } from './stages.ts';

const job = (
	id: string,
	kind: string,
	status: JobLite['status'],
	extra: Partial<JobLite> = {}
): JobLite => ({
	id,
	kind,
	entityId: `doc-${id}`,
	status,
	attemptCount: 1,
	error: null,
	...extra
});

describe('the stages of the processing view', () => {
	it('is waiting for a stage without a job, done when every job succeeded, failed when one gave up', () => {
		const stages = stagesOf([
			job('1', 'ingest.parse', 'succeeded'),
			job('2', 'ingest.parse', 'succeeded'),
			job('3', 'ingest.segment', 'succeeded'),
			job('4', 'ingest.segment', 'failed', { error: 'boom', attemptCount: 3 })
		]);
		expect(stages.map((s) => s.state)).toEqual(['done', 'failed', 'waiting', 'waiting', 'waiting']);
		expect(stages[1]?.failures).toEqual([
			{ jobRunId: '4', entityId: 'doc-4', reason: 'boom', attempts: 3 }
		]);
		expect(isBusy(stages)).toBe(false);
	});

	it('counts only the latest run of a step for each document and for the course', () => {
		const course = { entityId: 'course-1' };
		const stages = stagesOf([
			job('01a1', 'ingest.draft-graph', 'failed', { ...course, error: 'DraftBusy' }),
			job('01a2', 'ingest.draft-graph', 'failed', { ...course, error: 'DraftBusy' }),
			job('01a3', 'ingest.draft-graph', 'running', course),
			job('01b1', 'ingest.parse', 'failed', { entityId: 'doc-a', error: 'boom' }),
			job('01b2', 'ingest.parse', 'succeeded', { entityId: 'doc-a' })
		]);
		const draft = stages.find((stage) => stage.kind === 'ingest.draft-graph')!;
		expect(draft).toMatchObject({ state: 'running', total: 1, running: 1, failed: 0 });
		expect(draft.failures).toEqual([]);
		expect(stages.find((stage) => stage.kind === 'ingest.parse')).toMatchObject({
			state: 'done',
			total: 1,
			failed: 0
		});
	});

	it('runs while a job runs or while some are queued after others finished, and averages the progress', () => {
		const stages = stagesOf([
			job('1', 'ingest.parse', 'succeeded'),
			job('2', 'ingest.parse', 'queued'),
			job('3', 'ingest.segment', 'running', { progress: { done: 1, total: 4 } }),
			job('4', 'ingest.segment', 'running', { progress: { done: 3, total: 4 } }),
			job('5', 'ingest.extract-tasks', 'queued')
		]);
		expect(stages.map((s) => s.state)).toEqual([
			'running',
			'running',
			'waiting',
			'waiting',
			'waiting'
		]);
		expect(stages[1]?.fraction).toBeCloseTo(0.5);
		expect(stages[0]?.fraction).toBeUndefined();
		expect(isBusy(stages)).toBe(true);
	});

	it('writes a price with the cents where they show something and more digits where they would not', () => {
		expect(formatCost(0, 'en')).toBe('$0.00');
		expect(formatCost(420_000, 'en')).toBe('$0.42');
		expect(formatCost(3_100, 'en')).toBe('$0.0031');
		expect(formatCost(1_234_000, 'de')).toMatch(/1,23/);
	});
});

describe('following the course on the event stream', () => {
	const jobs = [job('a', 'ingest.parse', 'running')];
	const body = (status: JobLite['status'], extra: Record<string, unknown> = {}) => ({
		data: { jobRunId: 'a', kind: 'ingest.parse', entityId: 'doc-a', status, attempt: 1, ...extra }
	});

	it('moves a running job with its progress, and asks the server when it ends', () => {
		const moved = applyJobEvent(jobs, 'job.progress', body('running', { done: 2, total: 5 }));
		expect(moved.reload).toBe(false);
		expect(moved.jobs[0]?.progress).toEqual({ done: 2, total: 5 });
		const ended = applyJobEvent(moved.jobs, 'job.succeeded', body('succeeded'));
		expect(ended.reload).toBe(true);
		expect(ended.jobs[0]).toMatchObject({ status: 'succeeded', progress: undefined });
	});

	it('asks the server about a job it has not seen, and ignores work that is not the pipeline', () => {
		const unseen = applyJobEvent(jobs, 'job.started', {
			data: { jobRunId: 'b', kind: 'ingest.segment', status: 'running' }
		});
		expect(unseen.reload).toBe(true);
		const other = applyJobEvent(jobs, 'job.started', {
			data: { jobRunId: 'c', kind: 'study.check', status: 'running' }
		});
		expect(other).toEqual({ jobs, reload: false });
	});

	it('listens on the channel of the course and stops when told to', () => {
		const listeners = new Map<string, (event: MessageEvent<string>) => void>();
		let closed = false;
		let url = '';
		const heard: string[] = [];
		const stop = watchCourse({
			courseId: 'c0',
			onevent: (type) => heard.push(type),
			eventSource: (address) => {
				url = address;
				return {
					addEventListener: (type, listener) => listeners.set(type, listener),
					close: () => (closed = true)
				} satisfies EventSourceLike;
			}
		});
		expect(url).toBe('/events?channel=course%3Ac0');
		listeners.get('job.progress')?.({
			data: JSON.stringify(body('running'))
		} as MessageEvent<string>);
		listeners.get('job.failed')?.({ data: 'not json' } as MessageEvent<string>);
		expect(heard).toEqual(['job.progress']);
		stop();
		expect(closed).toBe(true);
	});
});
