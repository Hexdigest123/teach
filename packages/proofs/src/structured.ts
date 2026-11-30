import { seededRandom, shuffled } from '@teach/core';

/** One step of a reference proof. */
export interface ReferenceStep {
	/** Markdown with formulas. */
	text: string;
	/** Passages of `text` that become gaps, each exactly as written in `text`. */
	gaps?: string[];
	/** A plausible wrong version of the step, for the find-the-error task. */
	flawed?: string;
}

export interface ReferenceProof {
	statement: string;
	steps: ReferenceStep[];
}

export type StructuredKind = 'ordering' | 'gaps' | 'find_error';

/** A task as an item needs it, ready to become a template and its items. */
export interface StructuredTask {
	kind: StructuredKind;
	answerType: 'ordering' | 'gaps' | 'choice';
	promptMd: string;
	choices: Record<string, unknown> & { schema_version: 1 };
	checkerSpec: { schema_version: 1; primitive: 'ordering' | 'gaps' | 'choice'; expected: unknown };
	referenceSolutionMd: string;
	expectedSeconds: number;
}

export const MIN_ORDERING_STEPS = 3;
export const MAX_GAPS_PER_TASK = 4;
export const MAX_FIND_ERROR_TASKS = 3;

const numbered = (steps: readonly string[]): string =>
	steps.map((text, index) => `${index + 1}. ${text}`).join('\n');

const solutionOf = (proof: ReferenceProof): string =>
	`${proof.statement}\n\n${numbered(proof.steps.map((step) => step.text))}`;

/** A stable seed from a text, so that the same reference proof gives the same tasks. */
function seedOf(text: string): number {
	let hash = 2166136261;
	for (let index = 0; index < text.length; index += 1) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

function orderingTask(proof: ReferenceProof): StructuredTask | null {
	const { steps } = proof;
	if (steps.length < MIN_ORDERING_STEPS || steps.some((step) => step.text.trim() === '')) {
		return null;
	}
	const ids = steps.map((_, index) => `p${index + 1}`);
	const random = seededRandom(seedOf(solutionOf(proof)));
	let order = shuffled(random, ids);
	// A shuffle that leaves the proof in order would be a gift: rotate it.
	if (order.every((id, index) => id === ids[index])) order = [...order.slice(1), order[0]!];
	return {
		kind: 'ordering',
		answerType: 'ordering',
		promptMd: `Put the steps of the proof in order.\n\n${proof.statement}`,
		choices: {
			schema_version: 1,
			pieces: order.map((id) => ({ id, text_md: steps[ids.indexOf(id)]!.text }))
		},
		checkerSpec: { schema_version: 1, primitive: 'ordering', expected: ids },
		referenceSolutionMd: solutionOf(proof),
		expectedSeconds: 30 * steps.length
	};
}

function gapsTask(proof: ReferenceProof): StructuredTask | null {
	const gapIds: string[] = [];
	const expected: string[] = [];
	const lines: string[] = [];
	const whole = proof.steps.map((step) => step.text).join('\n');
	for (const step of proof.steps) {
		let text = step.text;
		for (const gap of step.gaps ?? []) {
			if (gapIds.length >= MAX_GAPS_PER_TASK || gap.trim() === '') continue;
			const at = text.indexOf(gap);
			// A passage that stands elsewhere in the proof as well would give itself away.
			if (at < 0 || whole.split(gap).length !== 2) continue;
			const id = `g${gapIds.length + 1}`;
			gapIds.push(id);
			expected.push(gap.trim());
			text = `${text.slice(0, at)}[[${id}]]${text.slice(at + gap.length)}`;
		}
		lines.push(text);
	}
	if (gapIds.length === 0) return null;
	return {
		kind: 'gaps',
		answerType: 'gaps',
		promptMd: `${proof.statement}\n\n${numbered(lines)}`,
		choices: { schema_version: 1, gaps: gapIds.map((id) => ({ id })) },
		checkerSpec: { schema_version: 1, primitive: 'gaps', expected },
		referenceSolutionMd: solutionOf(proof),
		expectedSeconds: 45 * gapIds.length + 30
	};
}

function findErrorTasks(proof: ReferenceProof): StructuredTask[] {
	const tasks: StructuredTask[] = [];
	proof.steps.forEach((step, wrong) => {
		const flawed = step.flawed?.trim();
		if (!flawed || flawed === step.text.trim() || tasks.length >= MAX_FIND_ERROR_TASKS) return;
		const shown = proof.steps.map((s, index) => (index === wrong ? flawed : s.text));
		tasks.push({
			kind: 'find_error',
			answerType: 'choice',
			promptMd: `One step of this proof is wrong. Which one?\n\n${proof.statement}\n\n${numbered(shown)}`,
			choices: {
				schema_version: 1,
				multiple: false,
				options: proof.steps.map((_, index) => ({
					id: `s${index + 1}`,
					text_md: `${index + 1}`
				}))
			},
			checkerSpec: { schema_version: 1, primitive: 'choice', expected: `s${wrong + 1}` },
			referenceSolutionMd: `Step ${wrong + 1} should read: ${step.text}\n\n${solutionOf(proof)}`,
			expectedSeconds: 20 * proof.steps.length + 30
		});
	});
	return tasks;
}

/**
 * The structured tasks of a reference proof (PRF-1): put the steps in order, fill the gaps, find
 * the wrong step. They are ordinary ordering, gaps and choice items, checked by the answer key
 * like any other; only a free-text proof needs a rubric. The same proof always gives the same
 * tasks, so a rerun creates nothing new.
 */
export function generateStructuredTasks(proof: ReferenceProof): StructuredTask[] {
	const tasks: StructuredTask[] = [];
	const ordering = orderingTask(proof);
	if (ordering) tasks.push(ordering);
	const gaps = gapsTask(proof);
	if (gaps) tasks.push(gaps);
	tasks.push(...findErrorTasks(proof));
	return tasks;
}
