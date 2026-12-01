import { canDoInCourse, learnerStatuses, type LearnerStatus, type ParseStatus } from '@teach/core';
import { courseJobRuns, listSourceDocuments, type JobStatus } from '@teach/db';
import { loadForecasts } from '../game/today.ts';
import { loadSetting } from '../game/setting.ts';
import { loadGameView } from '../game/view.ts';
import { loadProgress, type ProgressDeps } from '../progress/progress.ts';
import { requireMember, type CourseEvent } from './access.ts';

/** How far the processing of the course has come, while it runs; null when nothing runs. */
export type ProcessingNotice =
	{ kind: 'files'; done: number; total: number } | { kind: 'steps'; open: number };

/**
 * What the dashboard says about the processing of a course, from the same rows the processing
 * page reads: while files are read, how many of them are done; after that, while steps of the
 * pipeline wait or run, how many are open. Files that were only uploaded and not sent on, and a
 * pipeline at rest, say nothing.
 */
export function processingNotice(
	documents: readonly { parseStatus: ParseStatus }[],
	jobs: readonly { status: JobStatus }[]
): ProcessingNotice | null {
	const sent = documents.filter((document) => document.parseStatus !== 'uploaded');
	const reading = sent.some(
		(document) => document.parseStatus === 'queued' || document.parseStatus === 'parsing'
	);
	if (reading) {
		const done = sent.filter(
			(document) => document.parseStatus === 'parsed' || document.parseStatus === 'failed'
		).length;
		return { kind: 'files', done, total: sent.length };
	}
	const open = jobs.filter((job) => job.status === 'queued' || job.status === 'running').length;
	return open > 0 ? { kind: 'steps', open } : null;
}

/**
 * The dashboard of a course: what to study next, how far the person has come, the exam, the
 * streak (unless the game elements are off) and, for the people who build the course, whether
 * its processing runs. It reads through the loaders of Today and of progress.
 */
export async function loadDashboard(deps: ProgressDeps, event: CourseEvent, courseId: string) {
	const { user, role } = await requireMember(deps.db, event, courseId);
	const now = (deps.now ?? (() => new Date()))();
	const [progress, { forecasts }, setting] = await Promise.all([
		loadProgress(deps, event, courseId),
		loadForecasts(deps, user.id, user.timeZone, [courseId], now),
		loadSetting(deps, event)
	]);
	const forecast = forecasts[0];
	const [game, processing] = await Promise.all([
		setting.mode === 'off'
			? null
			: loadGameView(
					deps.db,
					{
						userId: user.id,
						timeZone: user.timeZone,
						now,
						dueToday: forecast.dueCount > 0,
						introducibleToday: forecast.newSkills > 0
					},
					{ strip: false, badges: false }
				),
		canDoInCourse(role, 'manage_sources')
			? Promise.all([
					listSourceDocuments(deps.db, courseId),
					courseJobRuns(deps.db, courseId)
				]).then(([documents, jobs]) => processingNotice(documents, jobs))
			: null
	]);
	const counts: Record<LearnerStatus, number> = progress.counts;
	return {
		next: {
			dueCount: forecast.dueCount,
			dueMinutes: forecast.dueMinutes,
			newSkills: forecast.newSkills,
			nextInDays: forecast.nextInDays
		},
		progress: {
			skillCount: progress.skillCount,
			counts: Object.fromEntries(
				learnerStatuses.map((status) => [status, counts[status]])
			) as Record<LearnerStatus, number>,
			// Any skill past unseen means the person has begun.
			started: progress.skillCount > counts.unseen
		},
		streak: game === null ? null : { days: game.streak.days, litToday: game.streak.litToday },
		processing
	};
}
