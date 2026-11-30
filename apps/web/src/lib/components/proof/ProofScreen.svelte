<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Link from '../Link.svelte';
	import ProofFlow from './ProofFlow.svelte';
	import type { ProofPage } from '#lib/proofs/types.ts';

	let { data }: { data: ProofPage } = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.proofs_page_title({ course: data.course.title }))}</title>
</svelte:head>

<div class="screen">
	<main id="main" tabindex="-1" class="content">
		<Link href={resolve('/courses/[id]/study/proof', { id: data.course.id })}>
			{m.proofs_all()}
		</Link>
		{#key data.task.id}
			<ProofFlow
				courseId={data.course.id}
				task={data.task}
				initial={data.state}
				lang={data.course.locale}
			/>
		{/key}
	</main>
</div>

<style>
	.screen {
		min-height: 100dvh;
		background-color: var(--check-tint);
		color: var(--ink);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 6rem;
	}

	.content:focus {
		outline: none;
	}
</style>
