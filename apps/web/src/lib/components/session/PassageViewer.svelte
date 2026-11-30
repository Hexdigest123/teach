<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { PassageView } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import Icon from '../Icon.svelte';
	import RenderedContent from '../RenderedContent.svelte';

	interface Props {
		courseId: string;
		/** The passage to show; null while the viewer is closed. */
		passageId: string | null;
		lang?: string;
		onclose: () => void;
	}

	let { courseId, passageId, lang, onclose }: Props = $props();

	let view = $state<
		| { kind: 'loading' }
		| { kind: 'ready'; passage: PassageView }
		| { kind: 'missing' }
		| { kind: 'error' }
	>({ kind: 'loading' });
	let open = $state(false);

	$effect(() => {
		if (passageId === null) {
			open = false;
			return;
		}
		open = true;
		view = { kind: 'loading' };
		const controller = new AbortController();
		fetch(`/courses/${courseId}/study/passage/${passageId}`, {
			headers: { accept: 'application/json' },
			signal: controller.signal
		})
			.then(async (response) => {
				if (response.status === 404) view = { kind: 'missing' };
				else if (!response.ok) view = { kind: 'error' };
				else view = { kind: 'ready', passage: (await response.json()) as PassageView };
			})
			.catch(() => {
				if (!controller.signal.aborted) view = { kind: 'error' };
			});
		return () => controller.abort();
	});

	const pages = (passage: PassageView): string =>
		passage.pageFrom === passage.pageTo
			? m.passage_pages({ file: passage.filename, from: passage.pageFrom })
			: m.passage_pages_range({
					file: passage.filename,
					from: passage.pageFrom,
					to: passage.pageTo
				});
</script>

<!--
	@component
	The source passage of a citation: the text of the lecturer, with the file and the pages it is
	from, in a dialog over the task. The passage is shown the way it was written, with the
	lecturer's notation, so that the learner can check the explanation against it.
-->
<Dialog
	bind:open
	title={m.passage_title()}
	cancelLabel={m.passage_close()}
	size="regular"
	initialFocus="content"
	{onclose}
>
	{#if view.kind === 'loading'}
		<p class="status"><Icon name="loading" size="sm" />{m.passage_loading()}</p>
	{:else if view.kind === 'missing'}
		<Alert tone="info">{m.passage_missing()}</Alert>
	{:else if view.kind === 'error'}
		<Alert tone="error">{m.passage_error()}</Alert>
	{:else}
		<p class="where">
			<Icon name="file" size="sm" />
			<span>{pages(view.passage)}</span>
		</p>
		<!-- A region that scrolls takes the keyboard focus, so that it can be scrolled without a mouse. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="passage" tabindex="0" role="region" aria-label={pages(view.passage)}>
			<RenderedContent html={view.passage.html} {lang} />
		</div>
		<Button
			variant="quiet"
			size="dense"
			icon="external"
			href={`/courses/${courseId}/files/${view.passage.documentId}`}
		>
			{m.passage_open_file()}
		</Button>
	{/if}
</Dialog>

<style>
	.status,
	.where {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.75rem;
		color: var(--ink-muted);
	}

	.passage {
		max-height: 50dvh;
		margin-bottom: 0.75rem;
		padding: 0.75rem 1rem;
		overflow-y: auto;
		border: 2px solid var(--line);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
	}
</style>
