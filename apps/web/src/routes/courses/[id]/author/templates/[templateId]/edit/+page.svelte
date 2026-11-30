<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import TemplateForm from '#lib/components/author/TemplateForm.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.author_template_edit())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_template_edit()} />
<div class="mt-4">
	{#if data.answerType !== null}
		<TemplateForm
			courseId={data.courseId}
			templateId={data.templateId}
			answerType={data.answerType}
			skills={data.skills}
			primitives={data.primitives}
			values={data.values}
			{form}
		/>
	{/if}
</div>
