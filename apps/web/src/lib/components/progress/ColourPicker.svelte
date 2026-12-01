<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Icon from '../Icon.svelte';

	interface Props {
		/** The key of the chosen colour; two-way, so that a preview can follow it. */
		value: string;
		/** The name under which the choice goes with the form. */
		name?: string;
		colours: readonly string[];
		legend?: string;
		error?: string | null;
	}

	let {
		value = $bindable(),
		name = 'accent',
		colours,
		legend = m.progress_colour_legend(),
		error = null
	}: Props = $props();

	const words: Record<string, () => string> = {
		red: () => m.progress_colour_red(),
		orange: () => m.progress_colour_orange(),
		yellow: () => m.progress_colour_yellow(),
		green: () => m.progress_colour_green(),
		teal: () => m.progress_colour_teal(),
		blue: () => m.progress_colour_blue(),
		violet: () => m.progress_colour_violet(),
		pink: () => m.progress_colour_pink()
	};
</script>

<!--
	@component
	The choice of the colour of a course among the eight hues (09, "Colour"). Native radio
	buttons in one group, so that the arrow keys and a form work as they do everywhere. Each
	swatch has its name written under it, and the chosen one carries a tick: the colour is
	identity only and never the only thing that tells the options apart.
-->
<fieldset class="group">
	<legend class="legend">{legend}</legend>
	<div class="swatches">
		{#each colours as colour (colour)}
			<label class="swatch" data-course={colour}>
				<input
					type="radio"
					{name}
					value={colour}
					checked={value === colour}
					class="native"
					onchange={() => (value = colour)}
				/>
				<span class="chip" aria-hidden="true">
					{#if value === colour}<Icon name="check" />{/if}
				</span>
				<span class="word">{words[colour]?.() ?? colour}</span>
			</label>
		{/each}
	</div>
	{#if error}
		<p class="error"><Icon name="error" size="sm" /><span>{error}</span></p>
	{/if}
</fieldset>

<style>
	.group {
		display: grid;
		gap: 0.5rem;
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.legend {
		padding: 0;
		font-weight: 500;
	}

	.swatches {
		display: grid;
		/* As many in a row as fit, none wider than 7rem, so that all eight stand in one row on a wide screen. */
		grid-template-columns: repeat(auto-fill, minmax(5.5rem, 7rem));
		gap: 0.5rem;
	}

	.swatch {
		position: relative;
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		min-height: 44px;
		padding: 0.375rem;
		border-radius: var(--radius-card);
		cursor: pointer;
	}

	.native {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.chip {
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 4px;
		border-radius: 50%;
		background-color: var(--course);
		color: var(--course-ink);
	}

	.word {
		font-size: var(--text-caption);
	}

	.swatch:hover {
		background-color: var(--surface-sunken);
	}

	.native:checked ~ .word {
		font-weight: 800;
	}

	.swatch:has(.native:checked) {
		background-color: var(--course-tint);
		outline: 2px solid var(--course-deep);
	}

	.swatch:has(.native:focus-visible) {
		outline: 3px solid var(--accent-text);
		outline-offset: 2px;
	}

	.error {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		color: var(--danger-text);
		font-size: var(--text-caption);
	}
</style>
