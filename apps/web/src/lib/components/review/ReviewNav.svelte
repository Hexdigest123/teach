<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import SubNav from '../SubNav.svelte';

	interface Props {
		courseId: string;
		current: 'templates' | 'flags' | 'coverage';
	}

	let { courseId, current }: Props = $props();

	const items = $derived([
		{
			href: resolve('/courses/[id]/review/templates', { id: courseId }),
			label: m.review_nav_templates(),
			current: current === 'templates'
		},
		{
			href: resolve('/courses/[id]/review/flags', { id: courseId }),
			label: m.review_nav_flags(),
			current: current === 'flags'
		},
		{
			href: resolve('/courses/[id]/review/coverage', { id: courseId }),
			label: m.review_nav_coverage(),
			current: current === 'coverage'
		}
	]);
</script>

<!--
	@component
	The sections of the review workspace that hold the item factory: the template queue, the
	flags of learners and the coverage report.
-->
<SubNav label={m.review_items_nav_label()} {items} size="dense" />
