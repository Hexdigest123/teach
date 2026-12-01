/**
 * Where the skill map is looked at from: the graph is moved by `x` and `y` (pixels of the
 * viewport) and drawn `k` times its size. Pure, so that dragging and zooming can be tested.
 */

export interface MapView {
	x: number;
	y: number;
	k: number;
}

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export const minZoom = 0.15;
export const maxZoom = 2.5;

export const clampZoom = (k: number) => Math.min(maxZoom, Math.max(minZoom, k));

/** Zooms by a factor around a point of the viewport: what is under the point stays under it. */
export function zoomAt(view: MapView, factor: number, px: number, py: number): MapView {
	const k = clampZoom(view.k * factor);
	const ratio = k / view.k;
	return { k, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

/** The whole graph in the viewport, in the middle, and never larger than its own size. */
export function fitView(width: number, height: number, vw: number, vh: number, pad = 16): MapView {
	const k = clampZoom(Math.min(1, (vw - 2 * pad) / width, (vh - 2 * pad) / height));
	return { k, x: (vw - width * k) / 2, y: (vh - height * k) / 2 };
}

/** The first view: large enough to read, from the top left; a graph smaller than the viewport sits in its middle. */
export function startView(width: number, height: number, vw: number, vh: number): MapView {
	const k = Math.min(1, Math.max(0.75, vw / width));
	return {
		k,
		x: width * k < vw ? (vw - width * k) / 2 : 0,
		y: height * k < vh ? (vh - height * k) / 2 : 0
	};
}

/** A view with the box in the middle of the viewport, at the given zoom. */
export function centreOn(box: Box, vw: number, vh: number, k: number): MapView {
	const zoom = clampZoom(k);
	return {
		k: zoom,
		x: vw / 2 - (box.x + box.w / 2) * zoom,
		y: vh / 2 - (box.y + box.h / 2) * zoom
	};
}

/** Whether the whole box is in the viewport. */
export function inView(view: MapView, box: Box, vw: number, vh: number): boolean {
	const left = view.x + box.x * view.k;
	const top = view.y + box.y * view.k;
	return left >= 0 && top >= 0 && left + box.w * view.k <= vw && top + box.h * view.k <= vh;
}
