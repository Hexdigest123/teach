<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import ItemForm from '#lib/components/author/ItemForm.svelte';
	import TypePicker from '#lib/components/author/TypePicker.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.author_item_new())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_item_new()} />
<div class="mt-4">
	{#if data.answerType === null}
		<TypePicker courseId={data.courseId} kind="item" heading={m.author_choose_type()} />
	{:else}
		<ItemForm
			courseId={data.courseId}
			answerType={data.answerType}
			skills={data.skills}
			primitives={data.primitives}
			values={data.values}
			{form}
		/>
	{/if}
</div>
