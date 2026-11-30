<script lang="ts">
	import { tick } from 'svelte';
	import {
		layoutGraph,
		neighbour,
		type MapEdge,
		type MapKey,
		type MapSkill
	} from '#lib/review/graph-layout.ts';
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
	let zoom = $state(1);
	let root = $state<HTMLDivElement>();

	const arrows: MapKey[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

	/** Arrow keys move the focus between neighbours; Enter follows the link as it is. */
	async function move(event: KeyboardEvent, id: string) {
		if (!arrows.includes(event.key as MapKey)) return;
		event.preventDefault();
		const target = neighbour(layout, id, event.key as MapKey);
		await tick();
		root?.querySelector<SVGAElement>(`[data-node="${target}"]`)?.focus();
	}

	const short = (name: string) => (name.length > 24 ? `${name.slice(0, 23)}…` : name);
	const clamp = (value: number) => Math.min(2, Math.max(0.5, Math.round(value * 100) / 100));
</script>

<!--
	@component
	The prerequisite graph as a picture, in columns from foundations to advanced. A line from
	one skill to another says that the first is needed for the second; a dashed line joins skills
	that are easily mixed up. Every skill is a link, the arrow keys move between neighbours, and the
	same skills are in the list next to it.
-->
<div class={['map', className]} bind:this={root}>
	<div class="tools">
		<Button
			variant="quiet"
			size="dense"
			icon="minus"
			aria-label={m.review_map_zoom_out()}
			onclick={() => (zoom = clamp(zoom - 0.25))}
		/>
		<span class="level" aria-live="polite">{Math.round(zoom * 100)} %</span>
		<Button
			variant="quiet"
			size="dense"
			icon="plus"
			aria-label={m.review_map_zoom_in()}
			onclick={() => (zoom = clamp(zoom + 0.25))}
		/>
		<Button
			variant="quiet"
			size="dense"
			icon="refresh"
			aria-label={m.review_map_zoom_reset()}
			onclick={() => (zoom = 1)}
		/>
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
	<div class="scroll">
		<svg
			role="group"
			aria-label={m.review_map_label()}
			width={layout.width * zoom}
			height={layout.height * zoom}
			viewBox={`0 0 ${layout.width} ${layout.height}`}
		>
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
			{#each layout.edges as edge (`${edge.from}|${edge.to}|${edge.type}`)}
				<path
					d={edge.path}
					class={['line', edge.type === 'confusable' && 'dashed']}
					marker-end={edge.type === 'requires' ? 'url(#arrow)' : undefined}
					fill="none"
				>
					<title>
						{nameOf.get(edge.from)} → {nameOf.get(edge.to)}
					</title>
				</path>
			{/each}
			{#each placed as node (node.id)}
				<a
					href={node.link}
					data-node={node.id}
					aria-label={`${node.name}, ${node.status === 'approved' ? m.review_status_approved() : m.review_status_draft()}`}
					aria-current={node.id === selected ? 'true' : undefined}
					onkeydown={(event) => move(event, node.id)}
				>
					<rect
						x={node.x}
						y={node.y}
						width={layout.nodeWidth}
						height={layout.nodeHeight}
						rx="8"
						class={['node', node.status, node.id === selected && 'selected']}
					/>
					<text
						x={node.x + 12}
						y={node.y + layout.nodeHeight / 2}
						class="label"
						dominant-baseline="central"
					>
						{short(node.name)}
					</text>
					<title>{node.name}</title>
				</a>
			{/each}
		</svg>
	</div>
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
	.scroll {
		overflow: auto;
		max-block-size: 34rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-control);
		background: var(--surface-sunken);
	}
	svg {
		display: block;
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
		stroke: var(--accent-deep);
		stroke-width: 3;
		stroke-dasharray: none;
	}
	a:hover .node {
		fill: var(--accent-tint);
	}
</style>
