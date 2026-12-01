import { describe, expect, it } from 'vitest';
import { groupFindings, type PageFinding } from './findings.ts';

const one = (code: string, id: string, severity: 'error' | 'warning' = 'warning'): PageFinding => ({
	code,
	severity,
	skills: [{ id, name: id.toUpperCase() }]
});

describe('the findings of the graph check', () => {
	it('makes one line of a kind of finding, with each skill once, by name', () => {
		const groups = groupFindings([
			one('untestable', 'c'),
			one('untestable', 'a'),
			one('untestable', 'a'),
			one('isolated', 'b')
		]);
		expect(groups.map((group) => group.code)).toEqual(['untestable', 'isolated']);
		expect(groups[0].skills.map((skill) => skill.name)).toEqual(['A', 'C']);
	});

	it('puts errors first and keeps a finding about the whole course', () => {
		const groups = groupFindings([
			one('untestable', 'a'),
			one('untestable', 'b'),
			{ code: 'too_many_skills', severity: 'warning', skills: [] },
			one('cycle', 'c', 'error')
		]);
		expect(groups.map((group) => group.code)).toEqual(['cycle', 'untestable', 'too_many_skills']);
		expect(groups[2].skills).toEqual([]);
	});
});
