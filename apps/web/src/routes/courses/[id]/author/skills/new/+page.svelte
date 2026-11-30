<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import SkillForm from '#lib/components/author/SkillForm.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>{pageTitle(m.author_skill_new())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_skill_new()} />
<div class="mt-4">
	<SkillForm
		courseId={data.courseId}
		values={data.values}
		{form}
		action={`${resolve('/courses/[id]/author/skills/new', { id: data.courseId })}?/save`}
	/>
</div>
