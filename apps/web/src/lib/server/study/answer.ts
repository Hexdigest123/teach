import { toClientItem, type ClientLayout, type ServerItem } from '@teach/core';
import { AnswerShapeError, primitiveOf } from '@teach/verify';
import type { Primitive } from '@teach/verify';

/**
 * From what the answer inputs hold to what the checker of the item reads. The browser does not
 * know the primitive of its task (it is part of the key), so it sends the plain value of the
 * input and this module decides what that means: a set of numbers or intervals, a matrix, a
 * list of lines. Nothing here trusts the shape of the request; every function checks it.
 */

type Json = unknown;
type MathNode = Json;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const shapeError = (message: string): never => {
	throw new AnswerShapeError(message);
};

/** One formula as the math field reports it: the latex shown and the tree to check. */
function mathOf(raw: unknown, what: string): { latex: string; json: MathNode } {
	if (!isRecord(raw) || typeof raw.latex !== 'string' || raw.latex.length > 2000) {
		return shapeError(`${what} is not a formula`);
	}
	if (raw.json === null || raw.json === undefined) {
		return shapeError(`${what} could not be read as a formula`);
	}
	return { latex: raw.latex, json: raw.json };
}

const isList = (node: MathNode, ...heads: string[]): node is [string, ...MathNode[]] =>
	Array.isArray(node) && typeof node[0] === 'string' && heads.includes(node[0]);

/** The elements of `{a, b}`: a Set or a List of the editor. A single value is a set of one. */
function elementsOf(node: MathNode): MathNode[] {
	if (isList(node, 'Set', 'List')) return node.slice(1);
	return [node];
}

/** One end of an interval: `["Open", x]` is excluded, anything else included. */
function endOf(node: MathNode): { value: MathNode; closed: boolean } {
	if (isList(node, 'Open') && node.length === 2) return { value: node[1], closed: false };
	if (isList(node, 'Closed') && node.length === 2) return { value: node[1], closed: true };
	return { value: node, closed: true };
}

interface IntervalAnswer {
	lo: MathNode;
	hi: MathNode;
	lo_closed: boolean;
	hi_closed: boolean;
}

/**
 * Intervals as the editor writes them: `[a,b]` is a List (the editor cannot tell it from a
 * list of two), `(a,b)` a Tuple, a half-open one an Interval with an Open end, and a union of
 * them a Union.
 */
function intervalsOf(node: MathNode): IntervalAnswer[] {
	if (isList(node, 'Union')) return node.slice(1).flatMap(intervalsOf);
	if (isList(node, 'List') && node.length === 3) {
		return [{ lo: node[1], hi: node[2], lo_closed: true, hi_closed: true }];
	}
	if (isList(node, 'Tuple', 'Pair') && node.length === 3) {
		return [{ lo: node[1], hi: node[2], lo_closed: false, hi_closed: false }];
	}
	if (isList(node, 'Interval') && node.length === 3) {
		const lo = endOf(node[1]);
		const hi = endOf(node[2]);
		return [{ lo: lo.value, hi: hi.value, lo_closed: lo.closed, hi_closed: hi.closed }];
	}
	return shapeError('the answer is not an interval');
}

function mathAnswer(primitive: Primitive, raw: unknown): unknown {
	const { json } = mathOf(raw, 'the answer');
	switch (primitive) {
		case 'number':
		case 'probability':
		case 'expression':
		case 'function':
			return json;
		case 'number_set':
		case 'expression_set':
			return elementsOf(json);
		case 'interval':
			return intervalsOf(json);
		default:
			return shapeError('this task does not take a formula');
	}
}

const list = (...entries: unknown[]) => ['List', ...entries];

function matrixAnswer(primitive: Primitive, raw: unknown): unknown {
	if (primitive !== 'matrix' && primitive !== 'property') {
		return shapeError('this task does not take a matrix');
	}
	if (
		!isRecord(raw) ||
		!Array.isArray(raw.cells) ||
		raw.cells.length === 0 ||
		raw.cells.length > 20
	) {
		return shapeError('the matrix has no rows');
	}
	const rows = raw.cells.map((row: unknown) => {
		if (!Array.isArray(row) || row.length === 0 || row.length > 20) {
			return shapeError('the matrix has a row without entries');
		}
		return row.map((cell) => mathOf(cell, 'an entry').json);
	});
	if (new Set(rows.map((row) => row.length)).size !== 1) {
		return shapeError('the rows of the matrix differ in length');
	}
	return list(...rows.map((row) => list(...row)));
}

function stepsAnswer(raw: unknown): unknown {
	if (
		!isRecord(raw) ||
		!Array.isArray(raw.steps) ||
		raw.steps.length === 0 ||
		raw.steps.length > 40
	) {
		return shapeError('there is no line of the derivation');
	}
	return raw.steps.map((step: unknown) => mathOf(isRecord(step) ? step.math : null, 'a line').json);
}

const idList = (raw: unknown, what: string): string[] => {
	if (
		!Array.isArray(raw) ||
		raw.length > 200 ||
		!raw.every((id) => typeof id === 'string' && id.length <= 200)
	) {
		return shapeError(`${what} is not a list of ids`);
	}
	return raw as string[];
};

/** What the checker of the item reads, from the plain value of the answer input. */
export function toCheckerAnswer(item: ServerItem, raw: unknown): unknown {
	const primitive = primitiveOf(item.key.checkerSpec);
	const layout = toClientItem(item).layout;
	switch (layout.kind) {
		case 'math':
		case 'set':
			return mathAnswer(primitive, raw);
		case 'matrix':
			return matrixAnswer(primitive, raw);
		case 'steps':
			return stepsAnswer(raw);
		case 'choice': {
			const ids = idList(raw, 'the choice');
			if (layout.multiple) return ids;
			if (ids.length !== 1) return shapeError('choose one option');
			return ids[0];
		}
		case 'ordering': {
			const ids = idList(raw, 'the order');
			const wanted = new Set(layout.pieces.map((piece) => piece.id));
			if (
				new Set(ids).size !== wanted.size ||
				ids.length !== wanted.size ||
				!ids.every((id) => wanted.has(id))
			) {
				return shapeError('the order does not list every piece once');
			}
			return ids;
		}
		case 'gaps': {
			if (!isRecord(raw)) return shapeError('the gaps are not filled in');
			return layout.gaps.map((gap) => {
				const value = raw[gap.id];
				if (typeof value !== 'string' || value.length > 200) return shapeError('a gap is empty');
				return value.trim();
			});
		}
		case 'code':
			if (typeof raw !== 'string') return shapeError('the code is not text');
			return raw;
		case 'proof':
			// Judged against a rubric, on the screen of the proof (routes/courses/[id]/study/proof).
			return shapeError('a proof is answered on its own screen');
	}
}

/** One line of what the person entered, to show it again beside the verdict. */
export type DisplayLine =
	| { kind: 'math'; latex: string; note?: string }
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string };

const clip = (text: string, length = 4000): string => text.slice(0, length);

/** The echo of a valid answer, built from what the person sent and what the layout knows. */
export function displayOf(layout: ClientLayout, raw: unknown): DisplayLine[] {
	switch (layout.kind) {
		case 'math':
		case 'set':
			return [{ kind: 'math', latex: clip(mathOf(raw, 'the answer').latex, 2000) }];
		case 'matrix': {
			const cells = (raw as { cells: { latex: string }[][] }).cells;
			const body = cells
				.map((row) => row.map((cell) => clip(cell.latex, 200)).join(' & '))
				.join(' \\\\ ');
			return [{ kind: 'math', latex: `\\begin{pmatrix} ${body} \\end{pmatrix}` }];
		}
		case 'steps':
			return (raw as { steps: { math: { latex: string }; note?: unknown }[] }).steps.map(
				(step) => ({
					kind: 'math' as const,
					latex: clip(step.math.latex, 2000),
					...(typeof step.note === 'string' && step.note.trim() !== ''
						? { note: clip(step.note.trim(), 300) }
						: {})
				})
			);
		case 'choice': {
			const chosen = new Set(raw as string[]);
			return layout.options
				.filter((option) => chosen.has(option.id))
				.map((option) => ({ kind: 'text' as const, text: option.textMd }));
		}
		case 'ordering': {
			const byId = new Map(layout.pieces.map((piece) => [piece.id, piece.textMd]));
			return (raw as string[]).map((id) => ({ kind: 'text' as const, text: byId.get(id) ?? id }));
		}
		case 'gaps': {
			const values = raw as Record<string, string>;
			return layout.gaps.map((gap) => ({
				kind: 'text' as const,
				text: `${gap.id}: ${clip(values[gap.id] ?? '', 200)}`
			}));
		}
		case 'code':
			return [{ kind: 'code', text: clip(raw as string, 20_000) }];
		case 'proof':
			return [{ kind: 'text', text: clip(typeof raw === 'string' ? raw : '', 20_000) }];
	}
}
