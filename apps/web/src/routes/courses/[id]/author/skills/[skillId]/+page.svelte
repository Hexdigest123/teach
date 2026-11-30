<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import SkillForm from '#lib/components/author/SkillForm.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const action = $derived(
		`${resolve('/courses/[id]/author/skills/[skillId]', {
			id: data.courseId,
			skillId: data.skillId ?? ''
		})}?/save`
	);
</script>

<svelte:head>
	<title>{pageTitle(m.author_skill_edit())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.author_skill_edit()} />
<div class="mt-4">
	<SkillForm courseId={data.courseId} values={data.values} {form} {action} />
</div>
