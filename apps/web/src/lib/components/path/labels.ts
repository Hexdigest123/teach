import type { PathNodeKind } from '@teach/core';
import { m } from '#lib/paraglide/messages.js';
import type { PathNodeView } from './types.ts';

/** What a node is, as a word: "Introduction", "Practice 2", "Check", "Chest", "Review". */
export function kindWord(node: Pick<PathNodeView, 'kind' | 'lesson'>): string {
	switch (node.kind) {
		case 'intro':
			return m.path_kind_intro();
		case 'practice':
			return m.path_kind_practice({ lesson: node.lesson ?? 1 });
		case 'check':
			return m.path_kind_check();
		case 'chest':
			return m.path_kind_chest();
		case 'review':
			return m.path_kind_review();
	}
}

/** The word in the bubble over the current node: a chest is opened, a review reviewed, the rest started. */
export function actionWord(kind: PathNodeKind): string {
	if (kind === 'chest') return m.path_action_open();
	if (kind === 'review') return m.path_action_review();
	return m.path_action_start();
}

/** The state as the last word of the name. The current node says what pressing it does. */
export function stateWord(node: Pick<PathNodeView, 'kind' | 'state'>): string {
	switch (node.state) {
		case 'done':
			return m.path_state_done();
		case 'locked':
			return m.path_state_locked();
		case 'preparing':
			return m.path_state_preparing();
		case 'current':
			if (node.kind === 'chest') return m.path_state_open();
			if (node.kind === 'review') return m.path_state_review();
			return m.path_state_start();
	}
}

/** The accessible name of a node: "<kind word>: <label>, <state word>". */
export function nodeName(node: Pick<PathNodeView, 'kind' | 'lesson' | 'state' | 'label'>): string {
	return m.path_node_name({ kind: kindWord(node), label: node.label, state: stateWord(node) });
}
