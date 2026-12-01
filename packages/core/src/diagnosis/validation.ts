import { seededRandom, shuffled } from '../random';
import type { SkillGraph } from '../status/graph';
import type { DiagnosisState } from './types';

/** The kind of conclusion a validation probe tests: a skill inferred known, or one blocked. */
export type ValidationKind = 'inferred_known' | 'blocked';

export const validationKinds: readonly ValidationKind[] = ['inferred_known', 'blocked'];

export interface ValidationTarget {
	skillId: string;
	kind: ValidationKind;
}

/** A 32-bit seed from a text (FNV-1a), so a session id gives the same choice every time. */
export function seedOfText(text: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/**
 * The validation probes of a settled diagnosis: up to `count` skills, drawn at random with the
 * seed, among those the diagnosis settled without asking them (inferred known from a harder
 * skill, or blocked behind an unknown one) and that still have a probe (`available`). The answer
 * to such a probe changes nothing; comparing it with the conclusion measures how often the
 * conclusions of the graph are right. The same state, skills and seed give the same probes.
 */
export function chooseValidationProbes(
	graph: SkillGraph,
	state: DiagnosisState,
	available: ReadonlySet<string>,
	count: number,
	seed: number
): ValidationTarget[] {
	if (count <= 0) return [];
	const settled: ValidationTarget[] = [];
	for (const skillId of [...graph.skills].sort()) {
		const kind = state.marks.get(skillId)?.kind;
		if (!available.has(skillId)) continue;
		if (kind === 'inferred_known' || kind === 'blocked') settled.push({ skillId, kind });
	}
	return shuffled(seededRandom(seed), settled).slice(0, count);
}
