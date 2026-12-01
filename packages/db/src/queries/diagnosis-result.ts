import { inArray, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, misconception, studySession } from '../schema';

/** The names of misconceptions by id, retired ones included: a recorded answer keeps its name. */
export async function listMisconceptionLabels(
	db: Executor,
	ids: readonly string[]
): Promise<Map<string, string>> {
	const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
	if (unique.length === 0) return new Map();
	const rows = await db
		.select({ id: misconception.id, label: misconception.label })
		.from(misconception)
		.where(inArray(misconception.id, unique));
	return new Map(rows.map((row) => [row.id, row.label]));
}

/** What the validation probes of a course's diagnoses found for one kind of conclusion. */
export interface ValidationTally {
	/** `inferred_known`: concluded known from a harder skill; `blocked`: behind an unknown one. */
	kind: 'inferred_known' | 'blocked';
	/** Validation probes answered with a verdict ("I don't know" counts as wrong). */
	asked: number;
	/** Of those, answered correctly. For `inferred_known` that confirms the conclusion. */
	correct: number;
}

/**
 * Per kind of conclusion, how many validation probes the diagnoses of a course asked and how
 * many were answered correctly: the accuracy of the diagnosis' inferences (docs/03, research
 * review). Aggregates over all learners; a probe that is pending or undecided is not counted.
 * Both kinds are always listed.
 */
export async function diagnosisValidationByKind(
	db: Executor,
	courseId: string
): Promise<ValidationTally[]> {
	const result = await db.execute<{ kind: string; asked: number; correct: number }>(sql`
		select entry ->> 'kind' as kind,
			count(*)::int as asked,
			(count(*) filter (where ${attempt.outcome} = 'correct'))::int as correct
		from ${studySession}
		cross join lateral jsonb_array_elements(
			coalesce(${studySession.plan} -> 'validation', '[]'::jsonb)
		) as entry
		join ${attempt}
			on ${attempt.studySessionId} = ${studySession.id}
			and ${attempt.itemId}::text = entry ->> 'item_id'
			and ${attempt.validation}
		where ${studySession.courseId} = ${courseId}
			and ${studySession.mode} = 'diagnose'
			and ${attempt.outcome} in ('correct', 'incorrect', 'partial')
		group by 1`);
	const byKind = new Map(result.rows.map((row) => [row.kind, row]));
	return (['inferred_known', 'blocked'] as const).map((kind) => ({
		kind,
		asked: Number(byKind.get(kind)?.asked ?? 0),
		correct: Number(byKind.get(kind)?.correct ?? 0)
	}));
}
