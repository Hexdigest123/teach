<script lang="ts">
	import ProofScreen from '#lib/components/proof/ProofScreen.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<ProofScreen {data} />
