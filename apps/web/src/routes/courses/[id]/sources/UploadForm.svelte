<script lang="ts">
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import FileInput from '#lib/components/FileInput.svelte';
	import ProgressBar from '#lib/components/ProgressBar.svelte';
	import Select from '#lib/components/Select.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import { examRoleLabel, kindLabel } from '#lib/courses/labels.ts';
	import { formatBytes } from '#lib/courses/format-bytes.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileOutcome, UploadRefusal } from '#lib/server/courses/sources.ts';
	import {
		examRoles,
		guessSourceKind,
		recommendExamRole,
		sourceKinds,
		type ExamRole,
		type SourceKind
	} from '@teach/core';

	interface Props {
		courseId: string;
		accept: string[];
		limits: { maxFileBytes: number; maxFiles: number };
		/** The roles that the old exams of the course already have. */
		existingRoles: ExamRole[];
		/** What the server said about an upload that was posted without JavaScript. */
		posted?: { outcomes?: FileOutcome[]; refusal?: UploadRefusal } | null;
	}

	let { courseId, accept, limits, existingRoles, posted = null }: Props = $props();

	type State = 'ready' | 'sending' | 'stored' | 'duplicate' | 'refused' | 'failed';
	interface Entry {
		id: number;
		file: File;
		kind: SourceKind;
		/** Empty: the recommendation. */
		examRole: ExamRole | '';
		state: State;
		percent: number;
		/** What the server said: one outcome for a file, one per file in it for a zip archive. */
		outcomes: FileOutcome[];
	}

	const hydrated = useHydrated();
	const locale = getLocale();

	let entries = $state<Entry[]>([]);
	let picker = $state<HTMLInputElement | null>(null);
	let sending = $state(false);
	let total = $state(0);
	let finished = $state(0);
	let lost = $state(false);
	let nextId = 0;

	const kindOptions = $derived(
		sourceKinds.map((kind) => ({ value: kind, label: kindLabel[kind]() }))
	);

	/** The role the recommendation gives to the exam at `index`, after the exams before it. */
	function recommendedAt(index: number): ExamRole {
		const roles = [...existingRoles];
		for (const entry of entries.slice(0, index)) {
			if (entry.kind === 'exam' && entry.state !== 'refused')
				roles.push(entry.examRole === '' ? recommendExamRole(roles) : entry.examRole);
		}
		return recommendExamRole(roles);
	}

	function roleOptions(index: number) {
		const recommended = recommendedAt(index);
		return [
			{
				value: '',
				label: m.courses_recommended({ label: examRoleLabel[recommended]() })
			},
			...examRoles.map((role) => ({ value: role, label: examRoleLabel[role]() }))
		];
	}

	function addFiles(files: FileList | null) {
		if (files === null) return;
		const room = limits.maxFiles - entries.length;
		for (const file of [...files].slice(0, Math.max(room, 0))) {
			entries.push({
				id: nextId++,
				file,
				kind: guessSourceKind(file.name),
				examRole: '',
				state: 'ready',
				percent: 0,
				outcomes: []
			});
		}
		// The list holds the files now; the picker is empty again, so the same file can be chosen twice.
		if (picker !== null) picker.value = '';
	}

	function pick(event: Event & { currentTarget: HTMLInputElement }) {
		addFiles(event.currentTarget.files);
	}

	function remove(entry: Entry) {
		entries = entries.filter((other) => other !== entry);
	}

	/** One file, as one request, so that the bar says how far the upload is. */
	function send(entry: Entry): Promise<FileOutcome[] | 'network'> {
		return new Promise((resolve) => {
			const body = new FormData();
			body.append('file', entry.file);
			body.append('kind', entry.kind);
			body.append('examRole', entry.kind === 'exam' ? entry.examRole : '');
			const request = new XMLHttpRequest();
			request.open('POST', `/courses/${courseId}/sources?/upload`);
			request.setRequestHeader('x-sveltekit-action', 'true');
			request.setRequestHeader('accept', 'application/json');
			request.upload.onprogress = (event) => {
				if (event.lengthComputable) entry.percent = Math.round((event.loaded / event.total) * 100);
			};
			request.onerror = () => resolve('network');
			request.onload = () => {
				try {
					const result = deserialize(request.responseText);
					if (result.type === 'redirect') {
						window.location.assign(result.location);
						resolve('network');
						return;
					}
					const data = (result.type === 'error' ? undefined : result.data) as
						{ outcomes?: FileOutcome[] } | undefined;
					const outcomes = data?.outcomes ?? [];
					resolve(outcomes.length > 0 ? outcomes : [{ name: entry.file.name, status: 'failed' }]);
				} catch {
					resolve([{ name: entry.file.name, status: 'failed' }]);
				}
			};
			request.send(body);
		});
	}

	/**
	 * The state of a file after the server answered. An archive stays in the list as long as one
	 * of its files was refused or failed, so that the person can read which.
	 */
	function settle(outcomes: FileOutcome[]): State {
		if (outcomes.some((outcome) => outcome.status === 'failed')) return 'failed';
		if (outcomes.some((outcome) => outcome.status === 'refused')) return 'refused';
		return outcomes.some((outcome) => outcome.status === 'stored') ? 'stored' : 'duplicate';
	}

	async function upload(event: SubmitEvent) {
		// Without a list of files, the form is posted as it is and the server answers with a page.
		if (!hydrated.current || entries.length === 0) return;
		event.preventDefault();
		sending = true;
		lost = false;
		const queue = entries.filter((entry) => entry.state === 'ready' || entry.state === 'failed');
		total = queue.length;
		finished = 0;
		for (const entry of queue) {
			entry.state = 'sending';
			entry.percent = 0;
			const outcomes = await send(entry);
			if (outcomes === 'network') {
				entry.state = 'failed';
				lost = true;
				break;
			}
			entry.outcomes = outcomes;
			entry.state = settle(outcomes);
			finished += 1;
		}
		entries = entries.filter((entry) => entry.state !== 'stored');
		sending = false;
		await invalidateAll();
	}

	const problemText = (outcome: FileOutcome): string | null => {
		const size = formatBytes(limits.maxFileBytes, locale);
		switch (outcome.status) {
			case 'duplicate':
				return m.courses_upload_duplicate({ name: outcome.name });
			case 'failed':
				return m.courses_upload_failed({ name: outcome.name });
			case 'refused':
				switch (outcome.problem) {
					case 'unsupported_type':
						return m.courses_upload_unsupported_type({ name: outcome.name });
					case 'type_mismatch':
						return m.courses_upload_type_mismatch({ name: outcome.name });
					case 'empty':
						return m.courses_upload_empty({ name: outcome.name });
					case 'too_large':
						return m.courses_upload_too_large({ name: outcome.name, size });
					case 'invalid_file':
						return m.courses_upload_invalid_file({ name: outcome.name });
					case 'infected':
						return m.courses_upload_infected({ name: outcome.name });
					case 'course_full':
						return m.courses_upload_course_full({ name: outcome.name });
				}
				return null;
			default:
				return null;
		}
	};

	const refusalText = (refusal: UploadRefusal): string => {
		switch (refusal) {
			case 'no_files':
				return m.courses_refusal_no_files();
			case 'too_many_files':
				return m.courses_refusal_too_many_files({ count: limits.maxFiles });
			case 'request_too_large':
				return m.courses_refusal_request_too_large();
			case 'course_full':
				return m.courses_refusal_course_full();
			case 'unreadable':
				return m.courses_refusal_unreadable();
		}
	};

	/** The lines for one file of the list. The files of an archive that the course has are one line. */
	function entryProblems(entry: Entry): string[] {
		const duplicates = entry.outcomes.filter((outcome) => outcome.status === 'duplicate');
		const summed = duplicates.length > 1;
		return [
			...(summed
				? [m.courses_upload_archive_duplicates({ count: duplicates.length, name: entry.file.name })]
				: []),
			...entry.outcomes.flatMap((outcome) => {
				if (summed && outcome.status === 'duplicate') return [];
				const text = problemText(outcome);
				return text === null ? [] : [text];
			})
		];
	}

	// What the person has to read after an upload: a line per file that did not go through.
	const problems = $derived([
		...entries.flatMap(entryProblems),
		...(posted?.outcomes ?? []).flatMap((outcome) => {
			const text = problemText(outcome);
			return text === null ? [] : [text];
		}),
		...(posted?.refusal === undefined ? [] : [refusalText(posted.refusal)]),
		...(lost ? [m.courses_refusal_network()] : [])
	]);
	const storedCount = $derived(
		(posted?.outcomes ?? []).filter((outcome) => outcome.status === 'stored').length
	);

	const columns: TableColumn[] = $derived([
		{ id: 'name', header: m.courses_col_name(), rowHeader: true, minWidth: '12rem' },
		{ id: 'kind', header: m.courses_col_kind() },
		{ id: 'role', header: m.courses_col_role() },
		{ id: 'state', header: m.courses_col_state(), nowrap: true },
		{ id: 'actions', header: m.courses_col_actions(), headerHidden: true }
	]);
</script>

<Card>
	<h2 class="text-heading">{m.courses_sources_add()}</h2>
	<form
		method="POST"
		action="?/upload"
		enctype="multipart/form-data"
		onsubmit={upload}
		class="mt-4 grid gap-4"
	>
		<Field
			label={m.courses_pick()}
			hint={m.courses_pick_hint({
				size: formatBytes(limits.maxFileBytes, locale),
				count: limits.maxFiles
			})}
		>
			<FileInput
				bind:ref={picker}
				name={entries.length === 0 ? 'file' : undefined}
				multiple
				accept={accept.join(',')}
				prompt={m.courses_drop_prompt()}
				onchange={pick}
			/>
		</Field>

		{#if entries.length > 0}
			<Table
				caption={m.courses_queue_caption()}
				{columns}
				rows={entries}
				rowKey={(entry: Entry) => String(entry.id)}
				density="dense"
				minWidth="40rem"
			>
				{#snippet cell(entry: Entry, column: TableColumn)}
					{@const index = entries.indexOf(entry)}
					{#if column.id === 'name'}
						<span class="break-all">{entry.file.name}</span>
						<span class="block text-caption text-ink-muted">
							{formatBytes(entry.file.size, locale)}
						</span>
					{:else if column.id === 'kind'}
						<Field label={m.courses_col_kind()} labelHidden>
							<Select
								size="dense"
								bind:value={entry.kind}
								options={kindOptions}
								disabled={entry.state !== 'ready' && entry.state !== 'failed'}
							/>
						</Field>
					{:else if column.id === 'role'}
						{#if entry.kind === 'exam'}
							<Field label={m.courses_col_role()} labelHidden>
								<Select
									size="dense"
									bind:value={entry.examRole}
									options={roleOptions(index)}
									disabled={entry.state !== 'ready' && entry.state !== 'failed'}
								/>
							</Field>
						{/if}
					{:else if column.id === 'state'}
						{#if entry.state === 'sending'}
							{m.courses_queue_sending({ percent: entry.percent })}
						{/if}
					{:else}
						<Button
							variant="quiet"
							size="dense"
							icon="close"
							aria-label={m.courses_queue_remove({ name: entry.file.name })}
							disabled={sending}
							onclick={() => remove(entry)}
						/>
					{/if}
				{/snippet}
			</Table>
		{/if}

		{#if sending}
			<ProgressBar {total} done={finished} label={m.courses_upload_progress()} />
		{/if}

		{#each problems as text (text)}
			<Alert tone="error">{text}</Alert>
		{/each}
		{#if storedCount > 0}
			<Alert tone="success">
				{storedCount === 1
					? m.courses_upload_stored_one()
					: m.courses_upload_stored({ count: storedCount })}
			</Alert>
		{/if}

		<div>
			<Button type="submit" icon="upload" loading={sending}>
				{sending ? m.courses_uploading() : m.courses_upload()}
			</Button>
		</div>
	</form>
</Card>
