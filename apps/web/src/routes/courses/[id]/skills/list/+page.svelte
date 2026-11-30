<script lang="ts">
	import SkillsScreen from '../SkillsScreen.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<SkillsScreen {data} />
