import type { PathNode, PathUnit } from '@teach/core';
export interface PathNodeView extends PathNode {
	/** Skill name; for chest and review the unit title. */
	label: string;
}
export interface PathUnitView extends Omit<PathUnit, 'nodes'> {
	nodes: PathNodeView[];
}
export interface PathView {
	courseId: string;
	units: PathUnitView[];
	/** Key of the current node, or null when the course is finished or nothing can be started. */
	current: string | null;
}
