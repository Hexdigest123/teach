<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { CaptureView } from '#lib/handwriting/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Field from '../Field.svelte';
	import FileInput from '../FileInput.svelte';
	import { prepareForUpload } from './resize.ts';

	interface Props {
		courseId: string;
		sessionId: string;
		itemId: string;
		/** The most pages one answer may have. */
		maxPages?: number;
		onuploaded: (capture: CaptureView) => void;
	}

	let { courseId, sessionId, itemId, maxPages = 4, onuploaded }: Props = $props();

	let files = $state<File[]>([]);
	let previews = $state<string[]>([]);
	let sending = $state(false);
	let problem = $state<'failed' | 'too_large' | 'unreadable' | 'limit' | 'offline' | null>(null);
	let input: HTMLInputElement | null = $state(null);

	function choose(event: Event) {
		const picked = [...((event.currentTarget as HTMLInputElement).files ?? [])];
		for (const url of previews) URL.revokeObjectURL(url);
		files = [...files, ...picked].slice(0, maxPages);
		previews = files.map((file) => URL.createObjectURL(file));
		problem = null;
		// The same file can be chosen again after it was removed.
		if (input) input.value = '';
	}

	function remove(index: number) {
		for (const url of previews) URL.revokeObjectURL(url);
		files = files.filter((_, at) => at !== index);
		previews = files.map((file) => URL.createObjectURL(file));
	}

	async function send() {
		if (files.length === 0 || sending) return;
		sending = true;
		problem = null;
		try {
			const body = new FormData();
			body.set('sessionId', sessionId);
			body.set('itemId', itemId);
			for (const file of files) body.append('photo', await prepareForUpload(file));
			const response = await fetch(`/courses/${courseId}/study/photo/upload`, {
				method: 'POST',
				headers: { accept: 'application/json' },
				body
			});
			if (response.status === 413) problem = 'too_large';
			else if (response.status === 415 || response.status === 422) problem = 'unreadable';
			else if (response.status === 429) problem = 'limit';
			else if (!response.ok) problem = 'failed';
			else onuploaded((await response.json()) as CaptureView);
		} catch {
			problem = 'offline';
		} finally {
			sending = false;
		}
	}

	const message = $derived(
		problem === 'too_large'
			? m.handwriting_error_too_large()
			: problem === 'unreadable'
				? m.handwriting_error_unreadable()
				: problem === 'limit'
					? m.handwriting_error_limit()
					: problem === 'offline'
						? m.handwriting_error_offline()
						: m.handwriting_error_failed()
	);
</script>

<!--
	@component
	Takes the photos of a handwritten answer: the camera on a phone, the files of the device
	elsewhere. Up to four pages; each is brought down in the browser before it is sent.
-->
<section class="capture" aria-labelledby="capture-title">
	<h2 id="capture-title" class="title">{m.handwriting_capture_title()}</h2>
	<Field label={m.handwriting_capture_label()}>
		<FileInput
			bind:ref={input}
			accept="image/jpeg,image/png"
			capture="environment"
			multiple
			disabled={sending || files.length >= maxPages}
			onchange={choose}
		/>
	</Field>

	{#if previews.length > 0}
		<ul class="pages" aria-label={m.handwriting_pages_label()}>
			{#each previews as url, index (url)}
				<li class="page">
					<img src={url} alt={m.handwriting_page_alt({ page: index + 1 })} class="thumb" />
					<Button variant="quiet" icon="close" disabled={sending} onclick={() => remove(index)}>
						{m.handwriting_remove_page({ page: index + 1 })}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if problem}
		<Alert tone="error">{message}</Alert>
	{/if}

	<div class="actions">
		<Button icon="camera" loading={sending} disabled={files.length === 0} onclick={send}>
			{m.handwriting_read()}
		</Button>
	</div>
</section>

<style>
	.capture {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.title {
		margin: 0;
		font-size: 1.125rem;
	}

	.pages {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
		gap: 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.page {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.25rem;
	}

	.thumb {
		width: 100%;
		aspect-ratio: 4 / 3;
		object-fit: cover;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-sunken);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
	}
</style>
