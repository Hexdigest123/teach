<script lang="ts">
	import EmptyState from '../../EmptyState.svelte';
	import ErrorState from '../../ErrorState.svelte';
	import Illustration from '../Illustration.svelte';
	import { setGameElements, type GameElements } from '../game-elements.ts';
	import Mascot from '../Mascot.svelte';

	let { setting = 'full' }: { setting?: GameElements } = $props();
	setGameElements(() => setting);
</script>

<Mascot expression="happy" label="Lemma" />
<EmptyState title="Nothing here">
	{#snippet illustration()}<Illustration kind="empty" />{/snippet}
</EmptyState>
<ErrorState title="Failed" text="Try again." retryLabel="Retry">
	{#snippet illustration()}<Illustration kind="error" />{/snippet}
</ErrorState>
