<script lang="ts">
	import type { Component } from 'svelte';
	import { provideGameSetting, type GameSetting } from '#lib/game-elements.ts';

	// A page of the app inside what the layout gives it: the game setting in context, and the
	// attribute the layout puts on the main area.
	let {
		page: Page,
		data,
		setting
	}: { page: Component<{ data: never }>; data: unknown; setting: GameSetting } = $props();

	provideGameSetting(() => setting);
</script>

<main data-game={setting.mode}>
	<Page data={data as never} />
</main>
