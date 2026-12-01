import type { ServerItem } from '@teach/core';
import { clampRung } from '#lib/study/hints.ts';

/**
 * What the tutor may know of an item, decided by the rung of the hint ladder the learner has
 * reached. The key of an item stays on the server until a verdict exists; here the part of it
 * that a rung allows is cut out, and nothing else is ever put in the prompt.
 */

/**
 * The hints the author wrote for the rungs 1 to 3, from `key.hints.rungs[]` in either shape: the
 * factory's `{ rung, text_md }` objects, or the older plain strings, where the position gives the
 * rung (the first string is rung 1). One hint per rung, the first one written for it.
 */
export function authoredHintsOf(key: ServerItem['key']): { rung: number; textMd: string }[] {
	const rungs = (key.hints as { rungs?: unknown } | null)?.rungs;
	if (!Array.isArray(rungs)) return [];
	const found = new Map<number, string>();
	rungs.forEach((entry: unknown, index) => {
		const { rung, text_md: text } =
			typeof entry === 'string'
				? { rung: index + 1, text_md: entry }
				: ((entry ?? {}) as { rung?: unknown; text_md?: unknown });
		if (
			typeof rung === 'number' &&
			Number.isInteger(rung) &&
			rung >= 1 &&
			rung <= 3 &&
			typeof text === 'string' &&
			text.trim() !== '' &&
			!found.has(rung)
		) {
			found.set(rung, text.trim());
		}
	});
	return [...found].map(([rung, textMd]) => ({ rung, textMd }));
}

/**
 * The first step of a reference solution: the first paragraph, else the first line, else the
 * first sentence. A solution that is a single unit has no first step that is not also the end of
 * it, and gives none.
 */
export function firstStepOf(referenceSolutionMd: string | null): string | null {
	const text = referenceSolutionMd?.trim();
	if (!text) return null;
	const splitters: ((value: string) => string[])[] = [
		(value) => value.split(/\n\s*\n/),
		(value) => value.split(/\n/),
		(value) => value.split(/(?<=[.!?])\s+(?=[A-Z$\\])/)
	];
	for (const split of splitters) {
		const units = split(text)
			.map((unit) => unit.trim())
			.filter((unit) => unit !== '');
		if (units.length > 1) return units[0];
	}
	return null;
}

/** What is left of a text for comparing: no spacing, no TeX wrappers, fractions as a slash. */
export function normalised(text: string): string {
	let value = text.toLowerCase();
	for (let step = 0; step < 3; step += 1) {
		value = value.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
	}
	return value
		.replaceAll('\\left', '')
		.replaceAll('\\right', '')
		.replaceAll('\\cdot', '*')
		.replaceAll('\\times', '*')
		.replace(/\\[,;:! ]/g, '')
		.replace(/[$\s{}]/g, '')
		.replace(/\((\d+)\)/g, '$1');
}

/**
 * What the final answer is, as strings that must not appear in a tutor message below the top
 * rung: the last `= ...` of the reference solution, the correct options of a choice, and a plain
 * expected value. A safety net for what the prompt already forbids: it catches a model that
 * states the answer, not one that hints at it.
 */
export function secretsOf(item: ServerItem): string[] {
	const found = new Set<string>();
	const solution = item.key.referenceSolutionMd?.trim();
	if (solution) {
		const lastUnit =
			solution
				.split(/\n/)
				.filter((line) => line.trim() !== '')
				.at(-1) ?? '';
		const equals = lastUnit.lastIndexOf('=');
		if (equals >= 0) {
			const tail = lastUnit
				.slice(equals + 1)
				.replace(/[.$\s]+$/g, '')
				.replace(/^[$\s]+/g, '')
				.trim();
			if (tail !== '') found.add(tail);
		}
	}
	const expected = [item.key.checkerSpec?.expected, item.key.expected?.expected];
	const options = item.choices?.options ?? [];
	for (const value of expected) {
		if (typeof value === 'string' || typeof value === 'number') found.add(String(value));
		if (Array.isArray(value)) {
			for (const entry of value) {
				if (typeof entry !== 'string') continue;
				const option = options.find((candidate) => candidate.id === entry);
				if (option) found.add(option.text_md);
			}
		}
	}
	return [...found].map((secret) => secret.trim()).filter((secret) => secret !== '');
}

export interface TutorContext {
	rung: number;
	taskMd: string;
	authoredHints: string[];
	firstStepMd: string | null;
	solutionMd: string | null;
	secrets: string[];
}

/** The task, and of the key only what the rung allows: the author's hints up to it, the first step from rung 3, the solution at 4. */
export function tutorContext(item: ServerItem, reached: number): TutorContext {
	const rung = clampRung(reached);
	const authoredHints = authoredHintsOf(item.key)
		.filter((hint) => hint.rung <= rung)
		.sort((a, b) => a.rung - b.rung)
		.map((hint) => hint.textMd);
	const solution = item.key.referenceSolutionMd;
	const firstStep = rung >= 3 ? firstStepOf(solution) : null;
	const secrets = rung >= 4 ? [] : secretsOf(item);
	return {
		rung,
		taskMd: item.promptMd,
		authoredHints,
		// A first step that contains the end of the solution is no first step.
		firstStepMd:
			firstStep !== null &&
			!secrets.some((secret) => normalised(firstStep).includes(normalised(secret)))
				? firstStep
				: null,
		solutionMd: rung >= 4 ? (solution ?? null) : null,
		secrets
	};
}
