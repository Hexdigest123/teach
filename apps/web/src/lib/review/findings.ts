/**
 * The findings of the graph check, one group per kind: a check that finds the same thing for
 * many skills is one line with the skills behind it, and not a line for each of them.
 */

export interface PageFinding {
	code: string;
	severity: 'error' | 'warning';
	skills: { id: string; name: string }[];
}

/** A kind of finding with every skill it concerns, once each, by name. */
export type FindingGroup = PageFinding;

/** Errors first, then the groups that concern the most skills. */
export function groupFindings(findings: readonly PageFinding[]): FindingGroup[] {
	const groups = new Map<string, FindingGroup>();
	const seen = new Map<string, Set<string>>();
	for (const finding of findings) {
		let group = groups.get(finding.code);
		let ids = seen.get(finding.code);
		if (!group || !ids) {
			group = { code: finding.code, severity: finding.severity, skills: [] };
			ids = new Set();
			groups.set(finding.code, group);
			seen.set(finding.code, ids);
		}
		if (finding.severity === 'error') group.severity = 'error';
		for (const skill of finding.skills) {
			if (ids.has(skill.id)) continue;
			ids.add(skill.id);
			group.skills.push(skill);
		}
	}
	for (const group of groups.values()) group.skills.sort((a, b) => a.name.localeCompare(b.name));
	return [...groups.values()].sort(
		(a, b) =>
			Number(b.severity === 'error') - Number(a.severity === 'error') ||
			b.skills.length - a.skills.length ||
			a.code.localeCompare(b.code)
	);
}
