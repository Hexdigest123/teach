<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import SubNav from '../SubNav.svelte';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		courseId: string;
		class?: string;
	}

	let { courseId, class: className }: Props = $props();

	const items = $derived.by(() => {
		const path = page.url.pathname;
		const base = `/courses/${courseId}`;
		return [
			{
				href: resolve('/courses/[id]/sources', { id: courseId }),
				label: m.review_nav_sources(),
				icon: 'files' as const,
				current: path.startsWith(`${base}/sources`)
			},
			{
				href: resolve('/courses/[id]/processing', { id: courseId }),
				label: m.review_nav_processing(),
				icon: 'processing' as const,
				current: path.startsWith(`${base}/processing`)
			},
			{
				href: resolve('/courses/[id]/review/graph', { id: courseId }),
				label: m.review_nav_graph(),
				icon: 'view-map' as const,
				current: path.startsWith(`${base}/review/graph`)
			},
			{
				href: resolve('/courses/[id]/review/mapping', { id: courseId }),
				label: m.review_nav_mapping(),
				icon: 'tasks' as const,
				current: path.startsWith(`${base}/review/mapping`)
			},
			{
				href: resolve('/courses/[id]/review/weights', { id: courseId }),
				label: m.review_nav_weights(),
				icon: 'weights' as const,
				current: path.startsWith(`${base}/review/weights`)
			},
			{
				href: resolve('/courses/[id]/review/templates', { id: courseId }),
				label: m.review_nav_templates(),
				icon: 'templates' as const,
				current: path.startsWith(`${base}/review/templates`)
			},
			{
				href: resolve('/courses/[id]/review/flags', { id: courseId }),
				label: m.review_nav_flags(),
				icon: 'flag' as const,
				current: path.startsWith(`${base}/review/flags`)
			},
			{
				href: resolve('/courses/[id]/review/coverage', { id: courseId }),
				label: m.review_nav_coverage(),
				icon: 'coverage' as const,
				current: path.startsWith(`${base}/review/coverage`)
			},
			{
				href: resolve('/courses/[id]/review/statements', { id: courseId }),
				label: m.review_nav_statements(),
				icon: 'statements' as const,
				current: path.startsWith(`${base}/review/statements`)
			}
		];
	});
</script>

<!--
	@component
	The steps of building a course, side by side: the files, the processing, the
	reviews that follow it, the item factory (templates, flags, coverage) and the formal statements. Every page of that work carries it.
-->
<SubNav label={m.review_nav_label()} {items} size="dense" tone="quiet" scroll class={className} />
