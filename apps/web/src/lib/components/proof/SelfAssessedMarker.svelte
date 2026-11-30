<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Chip from '../Chip.svelte';

	interface Props {
		class?: string;
	}

	let { class: className }: Props = $props();
</script>

<!--
	@component
	The marker of a skill whose progress rests on the agreement of an AI assessment and the
	learner's own, and on no answer key: it is shown next to the status of such a skill in every
	progress view (docs/07, tier 3).
-->
<Chip tone="neutral" icon="info" class={className} title={m.proofs_self_assessed_title()}>
	{m.proofs_self_assessed()}
</Chip>
