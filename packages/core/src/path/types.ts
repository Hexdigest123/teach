export const pathNodeKinds = ['intro', 'practice', 'check', 'chest', 'review'] as const;
export type PathNodeKind = (typeof pathNodeKinds)[number];
/**
 * done: passed; current: the one node that may be started; locked; preparing: its lesson has no
 * task to serve yet (a chest: no lesson of its unit has one), does not block.
 */
export type PathNodeState = 'done' | 'current' | 'locked' | 'preparing';
export interface PathNode {
	key: string; // 'skill:<skillId>:intro' | 'skill:<skillId>:practice-1' | 'skill:<skillId>:practice-2' | 'skill:<skillId>:check' | 'unit:<unitId>:chest' | 'unit:<unitId>:review'
	kind: PathNodeKind;
	unitId: string;
	skillId: string | null;
	lesson: number | null; // 1 or 2 for practice, else null
	state: PathNodeState;
}
export type PathUnitState = 'done' | 'current' | 'locked';
export interface PathUnit {
	id: string;
	position: number; // 1-based
	title: string;
	summary: string | null;
	skillIds: string[]; // in path order
	state: PathUnitState;
	nodes: PathNode[];
	/** A locked unit offers "Jump here?": a test-out over the units before it, from the current one. */
	testOut: boolean;
}
