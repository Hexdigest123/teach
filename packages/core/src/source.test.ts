import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	canManageSources,
	canReadSource,
	courseMemberRoles,
	examRoles,
	guessArchiveMemberKind,
	guessSourceKind,
	recommendExamRole,
	sourceKinds,
	type ExamRole
} from './source';

describe('the roles of old exams', () => {
	it('recommends mock for one exam, mock and practice for two, one of each for three', () => {
		const assign = (count: number): ExamRole[] => {
			const roles: ExamRole[] = [];
			for (let i = 0; i < count; i++) roles.push(recommendExamRole(roles));
			return roles;
		};
		expect(assign(1)).toEqual(['mock']);
		expect(assign(2).sort()).toEqual(['mock', 'practice']);
		expect(assign(3).sort()).toEqual(['calibration', 'mock', 'practice']);
		expect(assign(5).filter((role) => role === 'mock')).toHaveLength(1);
		expect(assign(5).filter((role) => role === 'practice')).toHaveLength(3);
	});
});

describe('guessSourceKind', () => {
	it('reads the kind from the name', () => {
		expect(guessSourceKind('Klausur_2023.pdf')).toBe('exam');
		expect(guessSourceKind('Lösung Blatt 3.pdf')).toBe('solution');
		expect(guessSourceKind('uebung04.pdf')).toBe('sheet');
		expect(guessSourceKind('helpers.py')).toBe('code');
		expect(guessSourceKind('Skript Kapitel 2.pdf')).toBe('lecture');
	});

	it('reads the kind of a file in an archive from its path, else from the archive', () => {
		expect(guessArchiveMemberKind('solution/run_kmeans.py', 'sheet')).toBe('solution');
		expect(guessArchiveMemberKind('exercise/run.py', 'solution')).toBe('sheet');
		expect(guessArchiveMemberKind('Aufgabenstellung_SVM.pdf', 'lecture')).toBe('sheet');
		expect(guessArchiveMemberKind('solution_SVM/utility.py', 'solution')).toBe('solution');
		expect(guessArchiveMemberKind('Iris_dataset_CART.ipynb', 'solution')).toBe('solution');
		expect(guessArchiveMemberKind('data/data.csv', 'sheet')).toBe('sheet');
		expect(guessArchiveMemberKind('README.md', 'lecture')).toBe('lecture');
	});
});

describe('who may read a source', () => {
	const sources = [
		{ kind: 'lecture', examRole: null },
		{ kind: 'exam', examRole: 'mock' },
		{ kind: 'exam', examRole: 'calibration' },
		{ kind: 'exam', examRole: 'practice' },
		{ kind: 'exam', examRole: null }
	] as const;

	it('serves the mock exam to nobody and a learner no exam', () => {
		for (const role of courseMemberRoles) {
			expect(canReadSource(role, { kind: 'exam', examRole: 'mock' })).toBe(false);
			expect(canReadSource(role, { kind: 'exam', examRole: null })).toBe(false);
		}
		for (const source of sources.filter((s) => s.kind === 'exam'))
			expect(canReadSource('learner', source)).toBe(false);
	});

	it('serves calibration and practice exams to those who manage sources, and course material to all', () => {
		expect(canReadSource('owner', { kind: 'exam', examRole: 'calibration' })).toBe(true);
		expect(canReadSource('editor', { kind: 'exam', examRole: 'practice' })).toBe(true);
		for (const role of courseMemberRoles)
			expect(canReadSource(role, { kind: 'lecture', examRole: null })).toBe(true);
	});

	it('never serves an exam role to a learner, for any combination', () => {
		fc.assert(
			fc.property(
				fc.constantFrom(...sourceKinds),
				fc.constantFrom(null, ...examRoles),
				(kind, examRole) => {
					if (kind === 'exam' || examRole !== null)
						expect(canReadSource('learner', { kind, examRole })).toBe(false);
				}
			)
		);
		expect(canManageSources('learner')).toBe(false);
	});
});
