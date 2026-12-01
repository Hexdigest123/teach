<script lang="ts">
	import { tick, untrack } from 'svelte';
	import {
		labelLines,
		layoutGraph,
		linkedTo,
		neighbour,
		type MapEdge,
		type MapKey,
		type MapSkill
	} from '#lib/review/graph-layout.ts';
	import {
		centreOn,
		fitView,
		inView,
		startView,
		zoomAt,
		type Box,
		type MapView
	} from '#lib/review/map-view.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';

	interface Props {
		skills: MapSkill[];
		edges: MapEdge[];
		/** The skill that is open next to the map. */
		selected: string | null;
		/** Where choosing a skill leads, by skill. The nodes are links, so the map works without script. */
		hrefs: Record<string, string>;
		class?: string;
	}

	let { skills, edges, selected, hrefs, class: className }: Props = $props();

	const layout = $derived(layoutGraph(skills, edges));
	const placed = $derived(layout.nodes.map((node) => ({ ...node, link: hrefs[node.id] ?? '' })));
	const nameOf = $derived(new Map(skills.map((skill) => [skill.id, skill.name])));
	// With a skill open, it and the skills it is joined to stand out and the rest steps back.
	const near = $derived(selected === null ? null : linkedTo(edges, selected));

	let view = $state<MapView>({ x: 0, y: 0, k: 1 });
	let vw = $state(0);
	let vh = $state(0);
	let root = $state<HTMLDivElement>();
	let viewport = $state<HTMLDivElement>();
	let grabbing = $state(false);
	let started = false;

	function boxOf(id: string): Box | undefined {
		const node = layout.nodes.find((candidate) => candidate.id === id);
		return node && { x: node.x, y: node.y, w: layout.nodeWidth, h: layout.nodeHeight };
	}

	// The first view once the size of the map is known, with the open skill in the middle; later
	// an open skill that is out of view, as after choosing it in the list, is brought into it.
	$effect(() => {
		if (vw === 0 || vh === 0) return;
		const box = selected === null ? undefined : boxOf(selected);
		const current = untrack(() => view);
		if (!started) {
			started = true;
			view = box ? centreOn(box, vw, vh, 1) : startView(layout.width, layout.height, vw, vh);
		} else if (box && !inView(current, box, vw, vh)) {
			view = centreOn(box, vw, vh, Math.max(current.k, 0.75));
		}
	});

	// Dragging moves the map; two fingers zoom it. A press that hardly moves stays a click on the
	// skill under it, and a press that moved is no click at all.
	// Only read between events, so a plain record of the pressed pointers, by id.
	const pointers: Record<number, { x: number; y: number }> = {};
	const pressed = () => Object.values(pointers);
	let travelled = 0;
	let dragged = false;
	let spread = 0;

	function local(x: number, y: number) {
		const rect = viewport?.getBoundingClientRect();
		return { x: x - (rect?.left ?? 0), y: y - (rect?.top ?? 0) };
	}

	function pinch() {
		const [a, b] = pressed();
		return {
			spread: Math.hypot(a.x - b.x, a.y - b.y),
			middle: local((a.x + b.x) / 2, (a.y + b.y) / 2)
		};
	}

	function press(event: PointerEvent) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
		if (pressed().length === 1) {
			travelled = 0;
			dragged = false;
		} else if (pressed().length === 2) {
			spread = pinch().spread;
		}
	}

	function drag(event: PointerEvent) {
		const last = pointers[event.pointerId];
		if (!last) return;
		const dx = event.clientX - last.x;
		const dy = event.clientY - last.y;
		pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
		if (pressed().length >= 2) {
			const now = pinch();
			if (spread > 0) view = zoomAt(view, now.spread / spread, now.middle.x, now.middle.y);
			spread = now.spread;
			dragged = true;
			return;
		}
		travelled += Math.abs(dx) + Math.abs(dy);
		if (!dragged && travelled > 4) {
			dragged = true;
			grabbing = true;
			// Only now, so that a click on a skill still reaches its link.
			viewport?.setPointerCapture(event.pointerId);
		}
		if (dragged) view = { ...view, x: view.x + dx, y: view.y + dy };
	}

	function release(event: PointerEvent) {
		delete pointers[event.pointerId];
		if (viewport?.hasPointerCapture(event.pointerId))
			viewport.releasePointerCapture(event.pointerId);
		const left = pressed().length;
		if (left < 2) spread = 0;
		if (left === 0) grabbing = false;
	}

	function swallow(event: MouseEvent) {
		if (!dragged) return;
		event.preventDefault();
		event.stopPropagation();
		dragged = false;
	}

	// The wheel zooms around the pointer. Listened to by hand: the page must not scroll meanwhile.
	$effect(() => {
		const box = viewport;
		if (!box) return;
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.clientHeight : 1;
			const at = local(event.clientX, event.clientY);
			view = zoomAt(view, Math.exp(-event.deltaY * unit * 0.0015), at.x, at.y);
		};
		box.addEventListener('wheel', wheel, { passive: false });
		return () => box.removeEventListener('wheel', wheel);
	});

	const zoomBy = (factor: number) => (view = zoomAt(view, factor, vw / 2, vh / 2));
	const fit = () => (view = fitView(layout.width, layout.height, vw, vh));

	/** A skill reached with the keyboard is brought into view. */
	function reveal(event: FocusEvent, id: string) {
		const box = boxOf(id);
		if (!box || !(event.currentTarget as Element).matches(':focus-visible')) return;
		if (!inView(view, box, vw, vh)) view = centreOn(box, vw, vh, view.k);
	}

	const arrows: MapKey[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

	/** Arrow keys move the focus between neighbours; Enter follows the link as it is. */
	async function move(event: KeyboardEvent, id: string) {
		if (!arrows.includes(event.key as MapKey)) return;
		event.preventDefault();
		const target = neighbour(layout, id, event.key as MapKey);
		await tick();
		root?.querySelector<SVGAElement>(`[data-node="${target}"]`)?.focus();
	}
</script>

<!--
	@component
	The prerequisite graph as a picture, in columns from foundations to advanced. A line from
	one skill to another says that the first is needed for the second; a dashed line joins skills
	that are easily mixed up. The map is dragged to move it and zoomed with the wheel, two fingers
	or the buttons. Every skill is a link, the arrow keys move between neighbours, and the same
	skills are in the list under it.
-->
<div class={['map', className]} bind:this={root}>
	<div class="tools">
		<Button
			variant="quiet"
			size="dense"
			icon="minus"
			aria-label={m.review_map_zoom_out()}
			onclick={() => zoomBy(1 / 1.25)}
		/>
		<span class="level" aria-live="polite">{Math.round(view.k * 100)} %</span>
		<Button
			variant="quiet"
			size="dense"
			icon="plus"
			aria-label={m.review_map_zoom_in()}
			onclick={() => zoomBy(1.25)}
		/>
		<Button variant="quiet" size="dense" icon="fit" onclick={fit}>
			{m.review_map_fit()}
		</Button>
		<span class="legend">
			<svg width="28" height="8" aria-hidden="true">
				<line x1="0" y1="4" x2="28" y2="4" class="line" />
			</svg>
			{m.review_map_requires()}
			<svg width="28" height="8" aria-hidden="true">
				<line x1="0" y1="4" x2="28" y2="4" class="line dashed" />
			</svg>
			{m.review_map_confusable()}
		</span>
	</div>
	<!-- Dragging only moves the picture: the keyboard has the buttons and the arrow keys. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class={['viewport', grabbing && 'grabbing']}
		bind:this={viewport}
		bind:clientWidth={vw}
		bind:clientHeight={vh}
		onpointerdown={press}
		onpointermove={drag}
		onpointerup={release}
		onpointercancel={release}
		onclickcapture={swallow}
		ondragstart={(event) => event.preventDefault()}
	>
		<svg role="group" aria-label={m.review_map_label()}>
			<defs>
				<marker
					id="arrow"
					viewBox="0 0 8 8"
					refX="7"
					refY="4"
					markerWidth="7"
					markerHeight="7"
					orient="auto"
				>
					<path d="M 0 0 L 8 4 L 0 8 z" class="head" />
				</marker>
			</defs>
			<g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
				{#each layout.edges as edge (`${edge.from}|${edge.to}|${edge.type}`)}
					{@const hot = selected !== null && (edge.from === selected || edge.to === selected)}
					<path
						d={edge.path}
						class={[
							'line',
							edge.type === 'confusable' && 'dashed',
							hot && 'hot',
							near !== null && !hot && 'faded'
						]}
						marker-end={edge.type === 'requires' ? 'url(#arrow)' : undefined}
						fill="none"
					>
						<title>
							{nameOf.get(edge.from)} → {nameOf.get(edge.to)}
						</title>
					</path>
				{/each}
				{#each placed as node (node.id)}
					{@const lines = labelLines(node.name)}
					<a
						href={node.link}
						data-node={node.id}
						data-sveltekit-reset="false"
						class={near !== null && !near.has(node.id) ? 'faded' : undefined}
						aria-label={`${node.name}, ${node.status === 'approved' ? m.review_status_approved() : m.review_status_draft()}`}
						aria-current={node.id === selected ? 'true' : undefined}
						onkeydown={(event) => move(event, node.id)}
						onfocus={(event) => reveal(event, node.id)}
					>
						<rect
							x={node.x}
							y={node.y}
							width={layout.nodeWidth}
							height={layout.nodeHeight}
							rx="8"
							class={[
								'node',
								node.status,
								node.id === selected && 'selected',
								node.id !== selected && near?.has(node.id) && 'linked'
							]}
						/>
						<text class="label" dominant-baseline="central">
							{#each lines as line, index (index)}
								<tspan
									x={node.x + 12}
									y={node.y + layout.nodeHeight / 2 + (index - (lines.length - 1) / 2) * 17}
								>
									<!-- A space ends every line but the last, so that the label reads as the words
									of the name and matches it (WCAG 2.5.3). -->
									{line}{index < lines.length - 1 ? ' ' : ''}
								</tspan>
							{/each}
						</text>
						<title>{node.name}</title>
					</a>
				{/each}
			</g>
		</svg>
	</div>
	<p class="hint">{m.review_map_controls()}</p>
</div>

<style>
	.map {
		display: grid;
		gap: 0.5rem;
		min-inline-size: 0;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
	}
	.level {
		min-inline-size: 3.5rem;
		text-align: center;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.legend {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		margin-inline-start: auto;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.hint {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	/* The map takes the height of the screen, less the header, and is moved by dragging, not scrolled. */
	.viewport {
		overflow: hidden;
		block-size: max(24rem, calc(100dvh - 12rem));
		border: 1px solid var(--line);
		border-radius: var(--radius-control);
		background: var(--surface-sunken);
		cursor: grab;
		touch-action: none;
		user-select: none;
	}
	/* A finger on the map moves the map, so on a phone some of the page stays free to scroll it. */
	@media (max-width: 40rem) {
		.viewport {
			block-size: max(18rem, 60dvh);
		}
	}
	.viewport.grabbing {
		cursor: grabbing;
	}
	.viewport.grabbing a {
		cursor: grabbing;
	}
	svg {
		display: block;
	}
	.viewport svg {
		inline-size: 100%;
		block-size: 100%;
	}
	.line {
		stroke: var(--line-strong);
		stroke-width: 1.5;
	}
	.dashed {
		stroke-dasharray: 5 4;
	}
	.head {
		fill: var(--line-strong);
	}
	.line.hot {
		stroke: var(--accent);
		stroke-width: 2.5;
	}
	.faded {
		opacity: 0.25;
	}
	.node.linked {
		stroke: var(--accent);
		stroke-width: 2;
	}
	.node {
		fill: var(--surface-raised);
		stroke: var(--line-strong);
		stroke-width: 1.5;
	}
	.node.draft {
		stroke-dasharray: 4 3;
	}
	.node.selected {
		fill: var(--accent-tint);
		stroke: var(--accent);
		stroke-width: 2.5;
	}
	.label {
		fill: var(--ink);
		font-size: 13px;
		pointer-events: none;
	}
	a {
		outline: none;
		cursor: pointer;
	}
	a:focus-visible .node {
		stroke: var(--focus);
		stroke-width: 3;
		stroke-dasharray: none;
	}
	a:hover .node {
		fill: var(--accent-tint);
	}
</style>
