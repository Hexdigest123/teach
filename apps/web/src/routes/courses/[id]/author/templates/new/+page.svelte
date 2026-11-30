<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import TemplateForm from '#lib/components/author/TemplateForm.svelte';
	import TypePicker from '#lib/components/author/TypePicker.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.author_template_new())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_template_new()} />
<div class="mt-4">
	{#if data.answerType === null}
		<TypePicker courseId={data.courseId} kind="template" heading={m.author_choose_type()} />
	{:else}
		<TemplateForm
			courseId={data.courseId}
			templateId={null}
			answerType={data.answerType}
			skills={data.skills}
			primitives={data.primitives}
			values={data.values}
			{form}
		/>
	{/if}
</div>
