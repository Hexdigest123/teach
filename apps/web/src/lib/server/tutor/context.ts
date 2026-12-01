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

const balanced = (value: string): boolean => {
	let depth = 0;
	for (const char of value) {
		if ('({['.includes(char)) depth += 1;
		if (')}]'.includes(char)) depth -= 1;
		if (depth < 0) return false;
	}
	return depth === 0;
};

/** Words that state a result: "is 7", "gives 7", "ergibt 7". Only for digits: "is a" is ordinary text. */
const RESULT_WORDS =
	'is|are|equals?|equal to|gives?(?: us| you)?|makes?|becomes?|yields?|comes to|ist|sind|ergibt(?: sich)?|gleich|macht|wird(?: zu)?';

/**
 * Whether a text states the one-character value `value` as a result: after `=`, `\approx`, `≈`,
 * `→`, `⇒` or `:` (`x = 7`, `= x`, "the value: 7"), or, for a digit, after a word that states one
 * ("is 7", "gives 7", "ergibt 7"). Markdown emphasis and code marks (`*`, `_`, backticks) are
 * removed first, so "is **7**" and "x = `7`" count. The value must stand as a token of its own:
 * `= 72` and `is 7.5` do not state `7`. After a colon a letter counts only where it ends the clause
 * ("the variable: b."), since "Remember: a matrix" is ordinary text; a colon between two numbers
 * is a ratio or a time. Every other occurrence of the
 * character, as in "3 + 4" or "is a", is ordinary text.
 */
export function statesResult(text: string, value: string): boolean {
	const spaced = text
		.toLowerCase()
		.replace(/[*_`]/g, '')
		.replace(/[$\\{}]/g, ' ');
	const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const after = `(?:\\(\\s*)?${escaped}(?![0-9a-zäöüß]|[.,][0-9])`;
	const digit = /[0-9]/.test(value);
	// Not between two numbers: "3:7" is a ratio, "12:30" a time.
	const colon = `(?<![0-9]\\s*):\\s*${after}${digit ? '' : '(?=\\s*(?:$|[.,;!?)]))'}`;
	const symbols = `(?:(?<![<>!=])=(?!=)|≈|→|⇒|\\bapprox\\b)\\s*${after}|${colon}`;
	const words = `(?<![a-zäöüß])(?:${RESULT_WORDS})\\s+(?:now\\s+|then\\s+|just\\s+|nun\\s+|dann\\s+)?${after}`;
	return new RegExp(digit ? `${symbols}|${words}` : symbols, 'u').test(spaced);
}

/** What stands after each `=` (or `\approx`) of each line, up to where the formula or the clause ends. */
function valuesAfterEquals(text: string): string[] {
	const values: string[] = [];
	for (const line of text.split(/\n/)) {
		for (const part of line.split(/&?=|\\approx/).slice(1)) {
			const value = (part.split(/\$|,\s|;|\\\\|\\quad|\\text|\s(?=[A-Za-zÄÖÜäöüß]{3,})/)[0] ?? '')
				.replace(/[.\s]+$/g, '')
				.trim();
			values.push(value);
		}
	}
	return values;
}

/**
 * The intermediate results of a reference solution: what stands after each `=` (or `\approx`) of
 * each line, up to where the formula or the clause ends. A value of a single character is left
 * out here ("1" or "x" would stop every message; `shortResultsOf` has those), and so is one with
 * unbalanced brackets, which was cut in the middle. The final answer is `secretsOf`'s.
 */
export function intermediateResultsOf(referenceSolutionMd: string | null): string[] {
	const text = referenceSolutionMd?.trim();
	if (!text) return [];
	const found = new Set<string>();
	for (const value of valuesAfterEquals(text)) {
		const plain = normalised(value);
		if (plain.length >= 2 && value.length <= 40 && balanced(value)) found.add(value);
	}
	return [...found];
}

/**
 * The intermediate results of a reference solution that are a single character (`= 7`, `= x`).
 * They are held back only where a text states them as a result (`statesResult`), never wherever
 * the character occurs.
 */
export function shortResultsOf(referenceSolutionMd: string | null): string[] {
	const text = referenceSolutionMd?.trim();
	if (!text) return [];
	const found = new Set<string>();
	for (const value of valuesAfterEquals(text)) {
		const plain = normalised(value);
		if (plain.length === 1 && /[0-9a-zäöü]/.test(plain)) found.add(plain);
	}
	return [...found];
}

/** The step of the learner's answer where it first went wrong, numbered from 1, with its text. */
export interface WrongStep {
	line: number;
	textMd: string;
}

/** The sources that check an answer step by step; a model's guess at the wrong step is not one. */
const stepVerifiers = new Set(['cas', 'tests', 'lean', 'key']);

/**
 * The first wrong step of a practice answer, as the verifier found it: only for an answer that
 * was wrong or partly wrong, only from the verdict that decided it when its source is a
 * verifier, and only when the stored answer has that line.
 */
export function firstWrongStepOf(
	attempt: { outcome: string; outcomeSource: string | null; answer: unknown },
	verdicts: readonly { source: string; firstErrorStep: number | null }[]
): WrongStep | null {
	if (attempt.outcome !== 'incorrect' && attempt.outcome !== 'partial') return null;
	const deciding =
		verdicts.findLast((verdict) => verdict.source === attempt.outcomeSource) ?? verdicts.at(-1);
	const step = deciding?.firstErrorStep;
	if (!deciding || !stepVerifiers.has(deciding.source) || typeof step !== 'number' || step < 1) {
		return null;
	}
	const display = (attempt.answer as { display?: unknown } | null)?.display;
	const line = Array.isArray(display) ? (display[step - 1] as unknown) : undefined;
	const { kind, latex, text } = (line ?? {}) as { kind?: unknown; latex?: unknown; text?: unknown };
	const shown =
		kind === 'math' && typeof latex === 'string'
			? `$${latex.replaceAll('$', '')}$`
			: (kind === 'text' || kind === 'code') && typeof text === 'string'
				? text
				: null;
	return shown === null || shown.trim() === ''
		? null
		: { line: step, textMd: shown.trim().slice(0, 1000) };
}

export interface TutorContext {
	rung: number;
	taskMd: string;
	authoredHints: string[];
	firstStepMd: string | null;
	solutionMd: string | null;
	secrets: string[];
	/** Intermediate results of one character, held back only where stated as a result. */
	resultSecrets: string[];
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
	const finals = rung >= 4 ? [] : secretsOf(item);
	// A first step that contains the end of the solution is no first step.
	const firstStepMd =
		firstStep !== null &&
		!finals.some((secret) => normalised(firstStep).includes(normalised(secret)))
			? firstStep
			: null;
	// The intermediate results the rung has not given: not in the task, the hints given, or the first step.
	const given = normalised([item.promptMd, ...authoredHints, firstStepMd ?? ''].join(' '));
	const intermediate =
		rung >= 4
			? []
			: intermediateResultsOf(solution).filter((value) => !given.includes(normalised(value)));
	// One character: given only where the task, a hint or the first step states it as a result.
	const givenText = [item.promptMd, ...authoredHints, firstStepMd ?? ''].join('\n');
	const short =
		rung >= 4
			? []
			: shortResultsOf(solution).filter(
					(value) =>
						!finals.some((secret) => normalised(secret) === value) &&
						!statesResult(givenText, value)
				);
	return {
		rung,
		taskMd: item.promptMd,
		authoredHints,
		firstStepMd,
		solutionMd: rung >= 4 ? (solution ?? null) : null,
		secrets: [...new Set([...finals, ...intermediate])],
		resultSecrets: short
	};
}
