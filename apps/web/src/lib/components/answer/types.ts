/**
 * The value that each answer input holds and reports. They are what the
 * session player sends as the answer of an attempt, and what the verifier
 * (07, "Answer types and checker primitives") reads.
 *
 * packages/verify holds the zod schemas of the same answers. These types are
 * defined here until that package is merged; then each one should become the
 * inferred type of its schema, with the field names kept as they are.
 */

/** MathJSON, the structured tree that the verifier converts into sympy objects. */
export type MathJson = number | string | MathJson[] | { [key: string]: MathJson };

/**
 * One formula. `latex` is for display and is what the person sees again;
 * `json` is for checking. It is null when the field is empty, when the
 * formula does not parse, or when the parser could not be loaded.
 */
export interface MathValue {
	latex: string;
	json: MathJson | null;
}

/** What a screen may ask of a math field besides its value. */
export interface MathHandle {
	focus(): void;
	insert(latex: string): void;
}

export function emptyMath(): MathValue {
	return { latex: '', json: null };
}

/** A matrix or a vector as a grid of formulas: rows of the same length. A vector is one column. */
export interface MatrixValue {
	cells: MathValue[][];
}

/** One line of a derivation, with the note the person may add to it. */
export interface StepValue {
	math: MathValue;
	note: string;
}

export interface StepsValue {
	steps: StepValue[];
}

/** The ids of the chosen options. A single choice holds at most one. */
export type ChoiceValue = string[];

/** The ids of the items, in the order the person put them. */
export type OrderingValue = string[];

/** What was filled in per gap: the text typed, or the option picked. */
export type GapsValue = Record<string, string>;

/** The source of the program. */
export type CodeValue = string;

export interface ChoiceOption {
	id: string;
	label: string;
	/** A second line under the label. */
	hint?: string;
	disabled?: boolean;
}

export interface OrderingItem {
	id: string;
	label: string;
}

/** A cloze text is a list of these: running text and the gaps between. */
export type GapPart =
	| { kind: 'text'; text: string }
	| {
			kind: 'gap';
			id: string;
			/** With options the gap is a choice among them, without it is typed. */
			options?: string[];
	  };
