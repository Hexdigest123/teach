<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { CitationView } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import PassageViewer from './PassageViewer.svelte';

	interface Props {
		courseId: string;
		citations: CitationView[];
		lang?: string;
	}

	let { courseId, citations, lang }: Props = $props();

	let shown = $state<string | null>(null);
</script>

<!--
	@component
	The passages of the course material an explanation rests on, each with the sentence that
	rests on it. The button opens the passage in a dialog; focus comes back to it when it closes.
-->
{#if citations.length > 0}
	<section class="citations" aria-label={m.passage_sources()}>
		<h4 class="label">{m.passage_sources()}</h4>
		<ul class="list">
			{#each citations as citation (citation.passageId)}
				<li class="item">
					{#if citation.sentence}<q class="sentence" {lang}>{citation.sentence}</q>{/if}
					<Button
						variant="quiet"
						size="dense"
						icon="quote"
						onclick={() => (shown = citation.passageId)}
					>
						{m.passage_open()}
					</Button>
				</li>
			{/each}
		</ul>
	</section>
	<PassageViewer {courseId} passageId={shown} {lang} onclose={() => (shown = null)} />
{/if}

<style>
	.label {
		margin: 0 0 0.25rem;
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--ink-muted);
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.item {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.75rem;
	}

	.sentence {
		font-size: 0.875rem;
		font-style: italic;
	}
</style>
