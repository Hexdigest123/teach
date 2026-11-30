/**
 * Where a popover goes next to the control that opened it. The popover is in
 * the top layer and positioned in viewport coordinates, so this is plain
 * geometry: below the control when it fits, above when it does not and there
 * is more room there, and never outside the viewport, as on a phone.
 */

export interface Rect {
	top: number;
	bottom: number;
	left: number;
	right: number;
}

export interface Placement {
	left: number;
	top: number;
	/** The popover scrolls when its content is taller than the room it has. */
	maxHeight: number;
	side: 'below' | 'above';
}

export interface PlacementInput {
	trigger: Rect;
	popover: { width: number; height: number };
	viewport: { width: number; height: number };
	/** Which edge of the control the popover lines up with. */
	align?: 'start' | 'end';
	/** Space between the control and the popover, and to the edge of the viewport. */
	gap?: number;
	margin?: number;
}

export function computePlacement({
	trigger,
	popover,
	viewport,
	align = 'start',
	gap = 4,
	margin = 8
}: PlacementInput): Placement {
	const width = Math.min(popover.width, viewport.width - 2 * margin);
	const wanted = align === 'end' ? trigger.right - width : trigger.left;
	const left = Math.max(margin, Math.min(wanted, viewport.width - width - margin));

	const roomBelow = viewport.height - trigger.bottom - gap - margin;
	const roomAbove = trigger.top - gap - margin;
	const below = popover.height <= roomBelow || roomBelow >= roomAbove;
	const maxHeight = Math.max(0, below ? roomBelow : roomAbove);
	const height = Math.min(popover.height, maxHeight);
	const top = below ? trigger.bottom + gap : trigger.top - gap - height;
	return { left, top, maxHeight, side: below ? 'below' : 'above' };
}

/** Measures the open popover and places it. Call it after the popover is shown. */
export function placePopover(
	trigger: HTMLElement,
	popover: HTMLElement,
	options: { align?: 'start' | 'end'; matchWidth?: boolean } = {}
): void {
	const rect = trigger.getBoundingClientRect();
	popover.style.maxHeight = '';
	popover.style.minWidth = options.matchWidth ? `${rect.width}px` : '';
	const placement = computePlacement({
		trigger: rect,
		popover: { width: popover.offsetWidth, height: popover.offsetHeight },
		viewport: {
			width: document.documentElement.clientWidth,
			height: document.documentElement.clientHeight
		},
		align: options.align
	});
	popover.style.left = `${placement.left}px`;
	popover.style.top = `${placement.top}px`;
	popover.style.maxHeight = `${placement.maxHeight}px`;
	popover.dataset.side = placement.side;
	// Until it is placed the popover is invisible, so that it never flashes in the wrong place.
	popover.dataset.placed = '';
}
