<script lang="ts">
	import type { SVGAttributes } from 'svelte/elements';
	import { icons, type IconName } from './icons.ts';

	interface Props extends Omit<SVGAttributes<SVGSVGElement>, 'name' | 'children' | 'color'> {
		name: IconName;
		size?: 'sm' | 'md' | 'lg' | 'xl';
		/** What the icon says, when it stands alone. Without it the icon is decoration and hidden. */
		label?: string;
	}

	let { name, size = 'md', label, class: className, ...rest }: Props = $props();

	const Glyph = $derived(icons[name]);
</script>

<!--
	@component
	An icon of the interface by meaning, in the size and stroke of the tokens.
	It is decoration unless it gets a label: a screen reader skips it, and the
	words next to it say what it means. Alone, it needs the label.
-->
<Glyph
	class={['ui-icon', className]}
	data-size={size}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
	focusable="false"
	{...rest}
/>

<style>
	/* The svg is drawn by the icon package, so the styles reach it as global ones. */
	:global(.ui-icon) {
		flex-shrink: 0;
		width: var(--icon-size-md);
		height: var(--icon-size-md);
		stroke-width: var(--icon-stroke);
	}

	/* A stroke of the same width at every size, instead of one that scales with the drawing. */
	:global(.ui-icon *) {
		vector-effect: non-scaling-stroke;
	}

	:global(.ui-icon[data-size='sm']) {
		width: var(--icon-size-sm);
		height: var(--icon-size-sm);
	}

	:global(.ui-icon[data-size='lg']) {
		width: var(--icon-size-lg);
		height: var(--icon-size-lg);
	}

	:global(.ui-icon[data-size='xl']) {
		width: var(--icon-size-xl);
		height: var(--icon-size-xl);
		stroke-width: var(--icon-stroke-xl);
	}
</style>
