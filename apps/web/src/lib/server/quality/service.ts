import {
	bandCalibration,
	edgeValidity,
	inferenceAccuracy,
	learningCurves,
	masteryEquity,
	MIN_REPORT_ANSWERS,
	recallCalibration,
	type InferenceProbes
} from '@teach/core';
import {
	diagnosisValidationByKind,
	listReviewOutcomes,
	listSittingOutcomes,
	loadCourseTraces,
	skillNames,
	type Db
} from '@teach/db';
import type { ValidityReport } from '#lib/quality/types.ts';
import { mayDoInCourse } from '../courses/access.ts';
import { studiedCourse } from '../study/access.ts';

/**
 * Validation probes of the diagnosis per kind of inference (`validation_probes` of the policy).
 * A kind no probe was asked for is left out, so a course without any shows the empty state.
 */
async function loadInferenceProbes(db: Db, courseId: string): Promise<InferenceProbes[]> {
	return (await diagnosisValidationByKind(db, courseId)).filter((row) => row.asked > 0);
}

/**
 * The validity reports of a course (docs/03, "Validity reports"): mastery equity, learning curves,
 * prerequisite edges, diagnosis inferences, and the calibration of the schedule and of the
 * readiness band. For members who may see the course's statistics (owners and editors); for any
 * other member null; a person who is not a member gets the same 404 as for a missing course.
 */
export async function loadValidity(
	db: Db,
	user: { id: string } | null,
	courseId: string
): Promise<ValidityReport | null> {
	const course = await studiedCourse(db, user, courseId);
	if (!(await mayDoInCourse(db, user!.id, course.id, 'view_statistics'))) return null;
	const [{ traces, skillIds, edges }, names, reviews, sittings, probes] = await Promise.all([
		loadCourseTraces(db, course.id, course.policyVersion),
		skillNames(db, course.id),
		listReviewOutcomes(db, course.id),
		listSittingOutcomes(db, course.id),
		loadInferenceProbes(db, course.id)
	]);
	const name = (id: string) => names.get(id) ?? id;
	return {
		minimum: MIN_REPORT_ANSWERS,
		learners: traces.length,
		equity: masteryEquity(traces.flatMap((trace) => trace.episodes)),
		curves: learningCurves(
			traces.flatMap((trace) => trace.opportunities),
			skillIds
		).map((row) => ({ ...row, name: name(row.skillId) })),
		edges: edgeValidity(
			edges,
			traces.flatMap((trace) => trace.prerequisites)
		).map((row) => ({ ...row, fromName: name(row.from), toName: name(row.to) })),
		inferences: inferenceAccuracy(probes),
		recall: recallCalibration(reviews),
		band: bandCalibration(sittings)
	};
}
