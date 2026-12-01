<script lang="ts">
	import type { Component } from 'svelte';
	import { setGameElements, type GameElements } from '../../mascot/game-elements.ts';

	// A component of the path under a game elements setting, as the layout gives it, inside an
	// element that may ask for reduced motion.
	let {
		component: Inner,
		args,
		setting = 'full',
		motion
	}: {
		component: Component<Record<string, unknown>>;
		args: Record<string, unknown>;
		setting?: GameElements;
		motion?: 'reduced';
	} = $props();

	setGameElements(() => setting);
</script>

<div data-motion={motion}>
	<Inner {...args} />
</div>
