import { m } from '#lib/paraglide/messages.js';
import type { StageKind, StageState } from './stages.ts';

/** What a refused edit of the graph says, by the code of the refusal. */
export const graphProblem: Record<string, () => string> = {
	unknown_skill: () => m.review_problem_unknown_skill(),
	self_edge: () => m.review_problem_self_edge(),
	duplicate_edge: () => m.review_problem_duplicate_edge(),
	missing_edge: () => m.review_problem_missing_edge(),
	would_create_cycle: () => m.review_problem_would_create_cycle(),
	empty_name: () => m.review_problem_empty_name(),
	name_taken: () => m.review_problem_name_taken(),
	invalid_split: () => m.review_problem_invalid_split(),
	nothing_to_merge: () => m.review_problem_nothing_to_merge(),
	skill_retired: () => m.review_problem_skill_retired(),
	no_source: () => m.review_problem_no_source(),
	invalid_form: () => m.review_problem_invalid_form(),
	not_found: () => m.review_problem_not_found()
};

export const findingLabel: Record<string, () => string> = {
	cycle: () => m.review_finding_cycle(),
	no_source: () => m.review_finding_no_source(),
	too_broad: () => m.review_finding_too_broad(),
	untestable: () => m.review_finding_untestable(),
	too_few_skills: () => m.review_finding_too_few_skills(),
	too_many_skills: () => m.review_finding_too_many_skills(),
	duplicate_name: () => m.review_finding_duplicate_name(),
	isolated: () => m.review_finding_isolated()
};

export const stageLabel: Record<StageKind, () => string> = {
	'ingest.parse': () => m.processing_stage_parse(),
	'ingest.segment': () => m.processing_stage_segment(),
	'ingest.extract-tasks': () => m.processing_stage_tasks(),
	'ingest.draft-graph': () => m.processing_stage_graph(),
	'ingest.map-tasks': () => m.processing_stage_map()
};

export const stageStateLabel: Record<StageState, () => string> = {
	waiting: () => m.processing_state_waiting(),
	running: () => m.processing_state_running(),
	done: () => m.processing_state_done(),
	failed: () => m.processing_state_failed()
};

export const pageMethodLabel: Record<string, () => string> = {
	'text-layer': () => m.preview_method_text_layer(),
	vision: () => m.preview_method_vision(),
	direct: () => m.preview_method_direct()
};
