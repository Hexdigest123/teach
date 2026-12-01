<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { layoutMap, neighbour, wrapLabel, type Direction, type MapEdge } from './layout.ts';
	import { statusLabel } from './labels.ts';
	import StatusGlyph from './StatusGlyph.svelte';
	import type { PathSkill } from './types.ts';

	interface MapSkill extends PathSkill {
		stage: number;
	}

	interface Props {
		courseId: string;
		skills: MapSkill[];
		edges: MapEdge[];
	}

	let { courseId, skills, edges }: Props = $props();

	const layout = $derived(layoutMap(skills, edges));
	const at = $derived(new Map(layout.nodes.map((node) => [node.id, node])));
	const byId = $derived(new Map(skills.map((skill) => [skill.id, skill])));
	const drawn = $derived(
		edges
			.filter((edge) => at.has(edge.from) && at.has(edge.to))
			.map((edge) => ({
				...edge,
				from: at.get(edge.from)!,
				to: at.get(edge.to)!
			}))
	);

	const RADIUS = 26;

	function curve(edge: (typeof drawn)[number]): string {
		const { from, to } = edge;
		if (edge.type === 'requires') {
			const [x1, x2] = [from.x + RADIUS, to.x - RADIUS];
			const half = (x2 - x1) / 2;
			return `M${x1} ${from.y} C${x1 + half} ${from.y} ${x2 - half} ${to.y} ${x2} ${to.y}`;
		}
		// A mix-up is drawn as an arc that bows out of the way of the nodes between.
		const sameColumn = from.x === to.x;
		if (sameColumn) {
			const bow = from.x + RADIUS + 36;
			return `M${from.x + RADIUS - 4} ${from.y + 8} C${bow} ${from.y} ${bow} ${to.y} ${to.x + RADIUS - 4} ${to.y - 8}`;
		}
		const [left, right] = from.x < to.x ? [from, to] : [to, from];
		const top = Math.min(left.y, right.y) - RADIUS - 28;
		return `M${left.x + 8} ${left.y - RADIUS + 2} C${left.x + 8} ${top} ${right.x - 8} ${top} ${right.x - 8} ${right.y - RADIUS + 2}`;
	}

	const href = (skillId: string) =>
		resolve('/courses/[id]/skills/[skillId]', { id: courseId, skillId });

	function describe(skill: MapSkill): string {
		const needs = edges
			.filter((edge) => edge.type === 'requires' && edge.to === skill.id)
			.map((edge) => byId.get(edge.from)?.name)
			.filter((name) => name !== undefined);
		const base = m.progress_map_node({ name: skill.name, status: statusLabel[skill.status]() });
		const fragile = skill.fragile ? `, ${m.progress_status_fragile()}` : '';
		return needs.length === 0
			? `${base}${fragile}`
			: `${base}${fragile}, ${m.progress_map_needs({ names: needs.join(', ') })}`;
	}

	let figure = $state<HTMLElement>();

	const keys: Record<string, Direction> = {
		ArrowLeft: 'left',
		ArrowRight: 'right',
		ArrowUp: 'up',
		ArrowDown: 'down'
	};

	/** Arrow keys move to the nearest skill in that direction; Tab and Enter work as on any link. */
	function move(event: KeyboardEvent) {
		const direction = keys[event.key];
		if (direction === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
		const current = (event.target as Element).closest<SVGElement>('[data-skill]')?.dataset.skill;
		if (current === undefined) return;
		const next = neighbour(layout, current, direction);
		event.preventDefault();
		if (next !== null) {
			figure?.querySelector<SVGElement>(`[data-skill="${CSS.escape(next)}"]`)?.focus();
		}
	}
</script>

<!--
	@component
	The prerequisite graph as an SVG map: stages from left to right, the status nodes of the path,
	`requires` edges as arrows and `confusable` pairs as dashed arcs (09, "Skills"). Every node is
	a link; the arrow keys move between nodes, so the map works without a pointer. The list view
	is the alternative that needs no spatial reading.
-->
<figure class="map" bind:this={figure}>
	<p id="map-keys" class="sr-only">{m.progress_map_keys()}</p>
	<div class="scroll">
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<svg
			viewBox="0 0 {layout.width} {layout.height}"
			width={layout.width}
			height={layout.height}
			role="group"
			aria-label={m.progress_map_label({ count: skills.length })}
			aria-describedby="map-keys"
			onkeydown={move}
		>
			<defs>
				<marker
					id="map-arrow"
					viewBox="0 0 10 10"
					refX="9"
					refY="5"
					markerWidth="7"
					markerHeight="7"
					orient="auto-start-reverse"
				>
					<path d="M0 0 L10 5 L0 10 z" class="head" />
				</marker>
			</defs>
			{#each drawn as edge (`${edge.type}:${edge.from.id}:${edge.to.id}`)}
				<path
					class={['edge', edge.type]}
					d={curve(edge)}
					marker-end={edge.type === 'requires' ? 'url(#map-arrow)' : undefined}
				>
					<title>
						{edge.type === 'requires'
							? `${byId.get(edge.to.id)?.name}: ${m.progress_map_requires()} ${byId.get(edge.from.id)?.name}`
							: `${byId.get(edge.from.id)?.name} / ${byId.get(edge.to.id)?.name}: ${m.progress_map_confusable()}`}
					</title>
				</path>
			{/each}
			{#each layout.nodes as node (node.id)}
				{@const skill = byId.get(node.id)!}
				{@const lines = wrapLabel(skill.name)}
				<g transform="translate({node.x} {node.y})">
					<a class="skill" href={href(node.id)} data-skill={node.id} aria-label={describe(skill)}>
						<rect class="hit" x="-70" y="-34" width="140" height="96" rx="14" />
						<g transform="translate(-24 -24)">
							<StatusGlyph
								status={skill.status}
								fragile={skill.fragile}
								progress={skill.returnProgress}
							/>
						</g>
						<text class="label" text-anchor="middle" y="46">
							<!-- A space ends every line but the last, so that the label reads as the words of
							the name and matches it (WCAG 2.5.3); each line has a place of its own. -->
							{#each lines as line, index (index)}
								<tspan x="0" dy={index === 0 ? 0 : 14}>
									{line}{index < lines.length - 1 ? ' ' : ''}
								</tspan>
							{/each}
						</text>
						<title>{skill.name}</title>
					</a>
				</g>
			{/each}
		</svg>
	</div>
	<figcaption class="legend">
		<span class="key">
			<svg viewBox="0 0 36 10" aria-hidden="true" focusable="false">
				<path class="edge requires" d="M2 5 H28" marker-end="url(#map-arrow)" />
			</svg>
			{m.progress_map_requires()}
		</span>
		<span class="key">
			<svg viewBox="0 0 36 10" aria-hidden="true" focusable="false">
				<path class="edge confusable" d="M2 5 H34" />
			</svg>
			{m.progress_map_confusable()}
		</span>
	</figcaption>
</figure>

<style>
	.map {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.75rem;
		margin: 0;
	}

	.scroll {
		overflow-x: auto;
		padding: 0.5rem;
		border: 2px solid var(--line);
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.scroll > svg {
		display: block;
		max-width: none;
		margin-inline: auto;
	}

	.edge {
		fill: none;
		stroke: var(--ink-muted);
		stroke-width: 2.5;
	}

	.edge.confusable {
		stroke: var(--accent-text);
		stroke-dasharray: 6 5;
	}

	.head {
		fill: var(--ink-muted);
	}

	.skill {
		cursor: pointer;
		outline: none;
	}

	.hit {
		fill: transparent;
		stroke: transparent;
		stroke-width: 3;
	}

	.skill:hover .hit {
		fill: var(--surface-sunken);
	}

	.skill:focus-visible .hit {
		stroke: var(--accent-text);
		fill: var(--surface-sunken);
	}

	.label {
		fill: var(--ink);
		font-size: 13px;
		font-weight: 700;
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 1.25rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.key {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}

	.key svg {
		width: 2.25rem;
		height: 0.625rem;
	}
</style>
