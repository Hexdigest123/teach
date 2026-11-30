import type { HandwritingKind } from '@teach/prompts';

/** The layouts of the answer inputs that a photo can fill, and the kind each one is read as. */
export function handwritingKindOf(layout: {
	kind: string;
	gaps?: readonly { options?: readonly unknown[] | undefined }[];
}): HandwritingKind | null {
	switch (layout.kind) {
		case 'math':
			return 'formula';
		case 'set':
			return 'set';
		case 'matrix':
			return 'matrix';
		case 'steps':
			return 'steps';
		case 'code':
			return 'code';
		case 'gaps':
			// A gap that is chosen from a list is not a thing to photograph.
			return layout.gaps?.every((gap) => gap.options === undefined || gap.options.length === 0)
				? 'gaps'
				: null;
		default:
			return null;
	}
}
