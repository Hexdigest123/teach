import { readFileSync } from 'node:fs';
import { latexToMarkdown, paginate } from '../parse/text-formats';

/**
 * The fixture course: a short, original lecture on eigenvalues of small matrices with a sheet,
 * its solutions and a mock exam, released as CC0 (see `fixtures/linear-algebra/LICENSE.md`).
 */

const base = new URL('../../fixtures/linear-algebra/', import.meta.url);

const read = (name: string): Buffer => readFileSync(new URL(name, base));
const readText = (name: string): string => read(name).toString('utf8');

export type SkillKey =
	| 'eigen-concept'
	| 'charpoly'
	| 'compute-eigenvalues'
	| 'eigenspace'
	| 'diagonalisable'
	| 'matrix-power';

/** The names a skill goes by: the first is the reference name, the others are spellings that the drafting may produce. */
export const skillNames: Record<SkillKey, string[]> = {
	'eigen-concept': ['Eigenvalues and eigenvectors'],
	charpoly: ['Characteristic polynomial'],
	'compute-eigenvalues': ['Compute the eigenvalues of a 2x2 matrix', 'Eigenvalues of a 2x2 matrix'],
	eigenspace: ['Determine an eigenspace'],
	diagonalisable: ['Decide whether a matrix is diagonalisable'],
	'matrix-power': ['Powers of a diagonalisable matrix']
};

export interface FixtureFile {
	filename: string;
	mime: string;
	kind: 'lecture' | 'sheet' | 'solution' | 'exam';
	examRole: 'mock' | null;
	bytes: Uint8Array;
}

/** The files of the fixture course as they are uploaded. */
export function fixtureFiles(): FixtureFile[] {
	return [
		{
			filename: 'lecture.pdf',
			mime: 'application/pdf',
			kind: 'lecture',
			examRole: null,
			bytes: new Uint8Array(read('lecture.pdf'))
		},
		{
			filename: 'sheet.md',
			mime: 'text/markdown',
			kind: 'sheet',
			examRole: null,
			bytes: new Uint8Array(read('sheet.md'))
		},
		{
			filename: 'solutions.md',
			mime: 'text/markdown',
			kind: 'solution',
			examRole: null,
			bytes: new Uint8Array(read('solutions.md'))
		},
		{
			filename: 'exam-mock.md',
			mime: 'text/markdown',
			kind: 'exam',
			examRole: 'mock',
			bytes: new Uint8Array(read('exam-mock.md'))
		}
	];
}

/** The reference Markdown of the lecture, one entry per page: the LaTeX source, converted. */
export function referencePages(): string[] {
	return paginate(latexToMarkdown(readText('lecture.tex')));
}

export interface ReferenceGraphFile {
	skills: { key: string; name: string; aliases?: string[] }[];
	edges: { from: string; to: string }[];
}

export function referenceGraph(): ReferenceGraphFile {
	return JSON.parse(readText('reference/graph.json')) as ReferenceGraphFile;
}

/** Hand labels: the primary skill (a reference key) of each task, by file and label. */
export function referenceTaskSkills(): Record<string, Record<string, string>> {
	const labels = JSON.parse(readText('reference/task-skills.json')) as Record<string, unknown>;
	delete labels.note;
	return labels as Record<string, Record<string, string>>;
}
