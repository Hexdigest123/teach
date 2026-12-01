/**
 * The stages of the ingestion pipeline as the processing view draws them: one node per kind of
 * job, with a state that is read from the jobs of the course. Pure, so that the live view and the
 * server compute the same thing from the same rows.
 */

export const stageKinds = [
	'ingest.parse',
	'ingest.segment',
	'ingest.extract-tasks',
	'ingest.draft-graph',
	'ingest.map-tasks'
] as const;
export type StageKind = (typeof stageKinds)[number];

export const isStageKind = (kind: string): kind is StageKind =>
	(stageKinds as readonly string[]).includes(kind);

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type StageState = 'waiting' | 'running' | 'done' | 'failed';

/** What the view needs of one job: never its input, which can hold a file's hash. */
export interface JobLite {
	id: string;
	kind: string;
	entityId: string;
	status: JobStatus;
	attemptCount: number;
	error: string | null;
	/** The latest progress heard on the event stream, for a running job. */
	progress?: { done: number; total: number } | undefined;
}

export interface StageFailure {
	jobRunId: string;
	entityId: string;
	reason: string;
	attempts: number;
}

export interface Stage {
	kind: StageKind;
	state: StageState;
	total: number;
	succeeded: number;
	running: number;
	queued: number;
	failed: number;
	/** How far the running jobs are, as a share of their steps: undefined when none reports. */
	fraction: number | undefined;
	failures: StageFailure[];
}

/**
 * The job that says how a step stands for one document, or for the course: the latest one. A
 * step that ran again supersedes the run before it, so a draft of the course that waited in vain
 * while another one ran, or a parse redone after a correction, does not stay a failure. Job ids
 * are UUIDv7, ordered by the time they were made.
 */
function latestPerTarget(jobs: readonly JobLite[]): JobLite[] {
	const latest = new Map<string, JobLite>();
	for (const job of jobs) {
		const key = `${job.kind}|${job.entityId}`;
		const known = latest.get(key);
		if (known === undefined || job.id > known.id) latest.set(key, job);
	}
	return [...latest.values()];
}

export function stagesOf(jobs: readonly JobLite[]): Stage[] {
	const current = latestPerTarget(jobs);
	return stageKinds.map((kind) => {
		const own = current.filter((job) => job.kind === kind);
		const count = (status: JobStatus) => own.filter((job) => job.status === status).length;
		const succeeded = count('succeeded');
		const running = count('running');
		const queued = count('queued');
		const failed = count('failed');
		let state: StageState = 'waiting';
		if (own.length > 0) {
			if (running > 0) state = 'running';
			else if (queued > 0) state = succeeded > 0 || failed > 0 ? 'running' : 'waiting';
			else if (failed > 0) state = 'failed';
			else state = 'done';
		}
		const reporting = own.filter((job) => job.status === 'running' && job.progress?.total);
		const fraction =
			reporting.length === 0
				? undefined
				: reporting.reduce(
						(sum, job) => sum + Math.min(1, job.progress!.done / job.progress!.total),
						0
					) / reporting.length;
		return {
			kind,
			state,
			total: own.length,
			succeeded,
			running,
			queued,
			failed,
			fraction,
			failures: own
				.filter((job) => job.status === 'failed')
				.map((job) => ({
					jobRunId: job.id,
					entityId: job.entityId,
					reason: job.error ?? '',
					attempts: job.attemptCount
				}))
		};
	});
}

/** Whether anything of the pipeline is still on its way. */
export const isBusy = (stages: readonly Stage[]): boolean =>
	stages.some((stage) => stage.running > 0 || stage.queued > 0);

/** Millionths of a dollar as a price: "$0.42", or "$0.0031" where the cents would show nothing. */
export function formatCost(micro: number, locale: string): string {
	const dollars = micro / 1_000_000;
	const digits = dollars === 0 || dollars >= 0.1 ? 2 : dollars >= 0.01 ? 3 : 4;
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: digits,
		maximumFractionDigits: digits
	}).format(dollars);
}
