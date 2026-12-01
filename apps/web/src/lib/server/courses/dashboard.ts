import { canDoInCourse, type LearnerStatus, type ParseStatus } from '@teach/core';
import {
	courseJobRuns,
	listActiveItemsWithPurpose,
	listActiveProofItems,
	listSourceDocuments,
	loadStudySettings,
	type JobStatus
} from '@teach/db';
import type { PathView } from '#lib/components/path/types.ts';
import { loadForecasts } from '../game/today.ts';
import { loadSetting } from '../game/setting.ts';
import { loadGameView } from '../game/view.ts';
import { loadPath } from '../path/load.ts';
import type { SkillView } from '../progress/assemble.ts';
import { loadSkills, type ProgressDeps } from '../progress/progress.ts';
import { isCheckItem } from '../study/check-pool.ts';
import { dueReview, examIsNear } from '../study/compose.ts';
import { requireCourseAction, requireMember, type CourseEvent } from './access.ts';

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

/** How many lessons of the path are passed, of all that can be taken (those in preparation not counted). */
export function pathProgress(path: PathView): { done: number; total: number } {
	const nodes = path.units
		.flatMap((unit) => unit.nodes)
		.filter((node) => node.state !== 'preparing');
	return { done: nodes.filter((node) => node.state === 'done').length, total: nodes.length };
}

/**
 * What the home says over the path when there is no lesson to start: every lesson passed is a
 * course complete; lessons still in preparation (the factory runs, or tasks are missing) are being
 * prepared. Null while a lesson can be started, and for a path without lessons.
 */
export function pathNotice(path: PathView): 'complete' | 'preparing' | null {
	if (path.current !== null) return null;
	const nodes = path.units.flatMap((unit) => unit.nodes);
	if (nodes.length === 0) return null;
	if (nodes.some((node) => node.state === 'preparing')) return 'preparing';
	return nodes.every((node) => node.state === 'done') ? 'complete' : null;
}

/**
 * The home of a course: the lesson path of the person, with what goes beside it (the streak
 * unless the game elements are off, how much of the path is passed, the skills due for review)
 * and, for the people who build the course, whether its processing runs.
 */
export async function loadDashboard(deps: ProgressDeps, event: CourseEvent, courseId: string) {
	const { user, role } = await requireMember(deps.db, event, courseId);
	const now = (deps.now ?? (() => new Date()))();
	const [path, { forecasts }, setting, due] = await Promise.all([
		loadPath(deps.db, user.id, courseId, now),
		loadForecasts(deps, user.id, user.timeZone, [courseId], now),
		loadSetting(deps, event),
		dueReview(deps.db, user, courseId, now.getTime())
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
	return {
		path,
		notice: pathNotice(path),
		progress: pathProgress(path),
		/** As the practice hub counts them: the checks its session would serve. */
		dueCount: due.itemIds.length,
		streak: game === null ? null : { days: game.streak.days, litToday: game.streak.litToday },
		processing,
		/** The processing page is open to the role: the notice of lessons in preparation links to it. */
		mayProcess: canDoInCourse(role, 'manage_sources')
	};
}

/** A skill the practice hub offers to strengthen. */
export interface StrengthenSkill {
	id: string;
	name: string;
	status: LearnerStatus;
	fragile: boolean;
}

// The weaker a status, the earlier its skill is offered.
const weakFirst: Partial<Record<LearnerStatus, number>> = {
	learning: 0,
	provisional: 1,
	consolidating: 2,
	mastered: 3
};

/**
 * The skills the practice hub offers, weakest first: those whose check on the path is passed, and
 * those learned before the path existed (consolidating or mastered). Fragile skills come first,
 * then by status from learning to mastered, then in the order of the path.
 */
export function strengthenSkills(
	path: PathView,
	skills: readonly Pick<SkillView, 'id' | 'name' | 'status' | 'fragile'>[]
): StrengthenSkill[] {
	const order = path.units.flatMap((unit) => unit.skillIds);
	const place = new Map(order.map((id, index) => [id, index]));
	const checked = new Set(
		path.units.flatMap((unit) =>
			unit.nodes
				.filter((node) => node.kind === 'check' && node.state === 'done')
				.map((node) => node.skillId)
		)
	);
	return skills
		.filter(
			(skill) =>
				checked.has(skill.id) || skill.status === 'consolidating' || skill.status === 'mastered'
		)
		.map(({ id, name, status, fragile }) => ({ id, name, status, fragile }))
		.sort(
			(a, b) =>
				Number(b.fragile) - Number(a.fragile) ||
				(weakFirst[a.status] ?? 0) - (weakFirst[b.status] ?? 0) ||
				(place.get(a.id) ?? order.length) - (place.get(b.id) ?? order.length)
		);
}

/**
 * The practice hub of a course: the skills due for review and the minutes they take, for one
 * session over all of them, counted as that session chooses its tasks (`dueReview`); the skills
 * that are done, to practise one of them again; and the preparation for the exam across the
 * course: exam mode, and the proofs, which are answered on their own screen.
 */
export async function loadPracticeHub(deps: ProgressDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireCourseAction(deps.db, event, courseId, 'study');
	const now = (deps.now ?? (() => new Date()))();
	const [path, { forecasts }, { skills }, due, items, proofs, settings] = await Promise.all([
		loadPath(deps.db, user.id, courseId, now),
		loadForecasts(deps, user.id, user.timeZone, [courseId], now),
		loadSkills(deps, event, courseId, 'list'),
		dueReview(deps.db, user, courseId, now.getTime()),
		listActiveItemsWithPurpose(deps.db, courseId),
		listActiveProofItems(deps.db, courseId),
		loadStudySettings(deps.db, user.id, courseId)
	]);
	const forecast = forecasts[0];
	return {
		dueCount: due.itemIds.length,
		dueMinutes: Math.round(due.minutes),
		/** The session over the due skills was asked for when nothing was due any more. */
		nothingDue: event.url.searchParams.get('notice') === 'nothing-due',
		/** Exam mode draws from the check items; offered first when the exam is near. */
		exam: {
			available: items.some(isCheckItem),
			near: examIsNear(settings.examDate, now.getTime())
		},
		proofs: proofs.length,
		nextInDays: forecast.nextInDays,
		strengthen: strengthenSkills(path, skills)
	};
}
