<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import Mascot from '../mascot/Mascot.svelte';
	import { captionSide, shift, trailGeometry } from './layout.ts';
	import PathNode from './PathNode.svelte';
	import PathUnitBanner from './PathUnitBanner.svelte';
	import type { PathView } from './types.ts';

	interface Props {
		path: PathView;
		/** The url of the action that starts a node: `/courses/<id>/study?/start`. */
		startAction: string;
		/** The url of the action that starts a test-out, for "Jump here?". */
		testOutAction: string;
		/** The key of a node to celebrate, such as a chest that has just been opened. */
		highlight?: string;
		/** Scroll the current node into the middle of the screen when the trail appears. */
		scrollOnMount?: boolean;
		/** The heading level of the unit banners. */
		level?: 2 | 3;
		label?: string;
	}

	let {
		path,
		startAction,
		testOutAction,
		highlight,
		scrollOnMount = true,
		level = 2,
		label = m.path_label()
	}: Props = $props();

	let root: HTMLElement | undefined = $state();

	const units = $derived(
		path.units.map((unit) => ({
			unit,
			geometry: trailGeometry(unit.nodes.map((node) => node.state))
		}))
	);
	const headingId = (unitId: string) => `path-unit-${unitId}`;

	// The course home opens at the lesson that is next, not at the top of the course.
	onMount(() => {
		if (!scrollOnMount || !path.current || !root) return;
		const node = root.querySelector(`[data-node-key="${CSS.escape(path.current)}"]`);
		const still =
			matchMedia('(prefers-reduced-motion: reduce)').matches ||
			root.closest('[data-motion="reduced"]') !== null;
		node?.scrollIntoView({ block: 'center', behavior: still ? 'instant' : 'smooth' });
	});
</script>

<!--
	@component
	The lesson path of a course (12): the units one under the other, each opened by its banner and
	followed by its lessons on a trail that winds from side to side, wider where there is room. A
	dotted line joins the lessons and turns gold where it has been walked. Each skill is named
	beside its introduction; the mascot stands beside the current lesson. The trail is centred in
	the width it is given; the banners take all of it. On mount the current lesson is scrolled to
	the middle of the screen. Tab order is path order: only passed lessons and the current one
	are buttons, and "Jump here?" on a locked unit.
-->
<div class="path" bind:this={root} role="group" aria-label={label}>
	{#each units as { unit, geometry } (unit.id)}
		<section class="unit" aria-labelledby={headingId(unit.id)} data-state={unit.state}>
			<PathUnitBanner {unit} {testOutAction} id={headingId(unit.id)} {level} />
			<div class="trail" style:--rows={geometry.height}>
				<svg
					class="line"
					viewBox={`-2.5 0 5 ${geometry.height}`}
					preserveAspectRatio="none"
					aria-hidden="true"
					focusable="false"
				>
					<path class="rest" d={geometry.line} vector-effect="non-scaling-stroke" />
					{#if geometry.walked}
						<path class="walked" d={geometry.walked} vector-effect="non-scaling-stroke" />
					{/if}
				</svg>
				<ol class="steps">
					{#each unit.nodes as node, index (node.key)}
						<li
							class="step"
							style:--shift={shift(index)}
							data-current={node.state === 'current' || undefined}
							data-side={captionSide(index)}
						>
							<PathNode
								class="spot"
								{node}
								action={startAction}
								highlight={highlight === node.key}
							/>
							{#if node.kind === 'intro'}
								<!-- The name is in the node already; this is the same for the eye. -->
								<span class="caption" aria-hidden="true">
									<span class="skill">{node.label}</span>
									{#if node.state === 'preparing'}
										<span class="note">{m.path_preparing()}</span>
									{/if}
								</span>
							{/if}
							{#if node.state === 'current'}
								<Mascot class="mascot" expression="encouraging" size="sm" />
							{/if}
						</li>
					{/each}
				</ol>
			</div>
		</section>
	{/each}
</div>

<style>
	.path {
		/* The trail measures the room it is given, not the screen. */
		container-type: inline-size;
		display: grid;
		gap: 2.5rem;
	}

	.unit {
		display: grid;
		gap: 1.5rem;
	}

	.trail {
		/* One row per lesson, and a step to the side per place of the wind. */
		--row: 6rem;
		--step: 3.25rem;
		--spot: 4.5rem;
		position: relative;
		padding-block: 0.5rem 1rem;
	}

	@container (min-width: 36rem) {
		.trail {
			--step: 4.5rem;
		}
	}

	@container (min-width: 60rem) {
		.trail {
			--step: 6rem;
		}
	}

	.line {
		position: absolute;
		inset-block-start: 0.5rem;
		inset-inline-start: 50%;
		width: calc(5 * var(--step));
		height: calc(var(--rows) * var(--row));
		overflow: visible;
		translate: -50% 0;
	}

	:global([dir='rtl']) .line {
		translate: 50% 0;
		scale: -1 1;
	}

	.line path {
		fill: none;
		stroke-width: 6px;
		stroke-linecap: round;
	}

	.rest {
		stroke: var(--line-strong);
		stroke-dasharray: 0 14;
	}

	.walked {
		stroke: var(--mastered-deep);
	}

	.steps {
		position: relative;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.step {
		position: relative;
		height: var(--row);
	}

	.step[data-current] {
		height: calc(var(--row) * 1.5);
	}

	/* The node sits in the middle of the last row of its step, moved to its place in the wind. */
	.step > :global(.spot) {
		position: absolute;
		inset-block-end: calc(var(--row) / 2);
		inset-inline-start: calc(50% + var(--shift) * var(--step));
		translate: -50% 50%;
	}

	:global([dir='rtl']) .step > :global(.spot) {
		translate: 50% 50%;
	}

	/* The name of a skill beside its introduction, on the side with more room. */
	.caption {
		position: absolute;
		inset-block-end: calc(var(--row) / 2);
		display: grid;
		gap: 0.125rem;
		max-width: 16rem;
		translate: 0 50%;
	}

	.step[data-side='end'] .caption {
		inset-inline-start: calc(50% + var(--shift) * var(--step) + var(--spot) / 2 + 0.875rem);
		inset-inline-end: 0;
		text-align: start;
	}

	.step[data-side='start'] .caption {
		inset-inline-start: 0;
		inset-inline-end: calc(50% - var(--shift) * var(--step) + var(--spot) / 2 + 0.875rem);
		margin-inline-start: auto;
		text-align: end;
	}

	.skill {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		font-weight: 700;
		line-height: 1.3;
		overflow-wrap: break-word;
		hyphens: auto;
	}

	.note {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 600;
	}

	/* The mascot beside the current lesson, away from the caption, where the trail is wide. */
	.step > :global(.mascot) {
		display: none;
		position: absolute;
		inset-block-end: calc(var(--row) / 2);
		translate: 0 50%;
	}

	@container (min-width: 36rem) {
		.step > :global(.mascot) {
			display: block;
			width: 3.5rem;
		}
	}

	@container (min-width: 60rem) {
		.step > :global(.mascot) {
			width: 5.5rem;
		}
	}

	.step[data-side='end'] > :global(.mascot) {
		inset-inline-end: calc(50% - var(--shift) * var(--step) + var(--spot) / 2 + 2rem);
	}

	.step[data-side='start'] > :global(.mascot) {
		inset-inline-start: calc(50% + var(--shift) * var(--step) + var(--spot) / 2 + 2rem);
	}
</style>
