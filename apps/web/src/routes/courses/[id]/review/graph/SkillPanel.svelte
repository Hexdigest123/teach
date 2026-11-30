<script lang="ts">
	import { enhance } from '$app/forms';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import RadioGroup from '#lib/components/RadioGroup.svelte';
	import Select from '#lib/components/Select.svelte';
	import { findingLabel } from '#lib/review/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SkillDetail } from '#lib/server/review/graph.ts';

	interface Props {
		detail: SkillDetail;
		others: { id: string; name: string }[];
		hrefs: Record<string, string>;
	}

	let { detail, others, hrefs }: Props = $props();

	let removing = $state(false);
	const linked = (list: { id: string; name: string; rationale: string }[]) =>
		list.map((edge) => ({ ...edge, link: hrefs[edge.id] ?? '' }));
	let way = $state('requires');
	const otherOptions = $derived(others.map((skill) => ({ value: skill.id, label: skill.name })));
	const wayOptions = $derived([
		{ value: 'requires', label: m.review_edge_way_requires({ name: detail.name }) },
		{ value: 'required_by', label: m.review_edge_way_required_by({ name: detail.name }) },
		{ value: 'confusable', label: m.review_edge_way_confusable({ name: detail.name }) }
	]);
</script>

<section class="panel" aria-labelledby="skill-heading">
	<header class="head">
		<h2 id="skill-heading" class="text-heading">{detail.name}</h2>
		<div class="chips">
			<Chip tone={detail.status === 'approved' ? 'correct' : 'neutral'}>
				{detail.status === 'approved' ? m.review_status_approved() : m.review_status_draft()}
			</Chip>
			<Chip>{detail.kind}</Chip>
			<Chip>{detail.targetLevel}</Chip>
		</div>
	</header>

	{#if detail.descriptionMd !== ''}
		<p class="text-ink">{detail.descriptionMd}</p>
	{/if}

	{#if detail.findings.length > 0}
		<ul class="findings" aria-label={m.review_findings_title()}>
			{#each detail.findings as code (code)}
				<li><Chip tone="inconclusive" icon="warning">{findingLabel[code]?.() ?? code}</Chip></li>
			{/each}
		</ul>
	{/if}

	<div class="actions">
		{#if detail.status === 'draft'}
			<form method="POST" action="?/approve" use:enhance>
				<Input type="hidden" name="skill" value={detail.id} />
				<Button type="submit" size="dense" icon="check">{m.review_approve()}</Button>
			</form>
		{/if}
		<Button variant="danger" size="dense" icon="trash" onclick={() => (removing = true)}>
			{m.review_remove()}
		</Button>
	</div>

	<Disclosure summary={m.review_rename()}>
		<form method="POST" action="?/rename" use:enhance class="form">
			<Input type="hidden" name="skill" value={detail.id} />
			<Field label={m.review_field_name()}>
				<Input name="name" value={detail.name} size="dense" maxlength={200} required />
			</Field>
			<Button type="submit" variant="secondary" size="dense">{m.review_rename()}</Button>
		</form>
	</Disclosure>

	<Disclosure summary={m.review_merge()}>
		<form method="POST" action="?/merge" use:enhance class="form">
			<Input type="hidden" name="skill" value={detail.id} />
			<Field label={m.review_merge_into()}>
				<Select name="into" size="dense" options={otherOptions} value={otherOptions[0]?.value} />
			</Field>
			<Button type="submit" variant="secondary" size="dense" disabled={others.length === 0}>
				{m.review_merge()}
			</Button>
		</form>
	</Disclosure>

	<Disclosure summary={m.review_split()}>
		<form method="POST" action="?/split" use:enhance class="form">
			<Input type="hidden" name="skill" value={detail.id} />
			<Field label={m.review_split_part({ number: 1 })}>
				<Input name="name" value={detail.name} size="dense" maxlength={200} required />
			</Field>
			<Field label={m.review_split_part({ number: 2 })}>
				<Input name="name" size="dense" maxlength={200} required />
			</Field>
			<Field label={m.review_split_part({ number: 3 })}>
				<Input name="name" size="dense" maxlength={200} />
			</Field>
			<Button type="submit" variant="secondary" size="dense">{m.review_split()}</Button>
		</form>
	</Disclosure>

	<Disclosure summary={m.review_edge_add()}>
		<form method="POST" action="?/addEdge" use:enhance class="form">
			<Input type="hidden" name="skill" value={detail.id} />
			<RadioGroup legend={m.review_edge_way()} name="way" options={wayOptions} bind:value={way} />
			<Field label={m.review_edge_other()}>
				<Select name="other" size="dense" options={otherOptions} value={otherOptions[0]?.value} />
			</Field>
			<Field label={m.review_edge_rationale()}>
				<Input name="rationale" size="dense" maxlength={500} />
			</Field>
			<Button
				type="submit"
				variant="secondary"
				size="dense"
				icon="plus"
				disabled={others.length === 0}
			>
				{m.review_edge_add()}
			</Button>
		</form>
	</Disclosure>

	{#snippet edges(
		title: string,
		list: SkillDetail['requires'],
		kind: 'requires' | 'confusable',
		fromSelf: boolean
	)}
		{#if list.length > 0}
			<h3 class="sub">{title}</h3>
			<ul class="plain">
				{#each linked(list) as edge (edge.id)}
					<li class="row">
						<Link href={edge.link} variant="inline">{edge.name}</Link>
						<form method="POST" action="?/removeEdge" use:enhance>
							<Input type="hidden" name="skill" value={detail.id} />
							<Input type="hidden" name="from" value={fromSelf ? detail.id : edge.id} />
							<Input type="hidden" name="to" value={fromSelf ? edge.id : detail.id} />
							<Input type="hidden" name="type" value={kind} />
							<Button
								type="submit"
								variant="quiet"
								size="dense"
								icon="close"
								aria-label={m.review_edge_remove({ name: edge.name })}
							/>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	{/snippet}

	{@render edges(m.review_requires(), detail.requires, 'requires', false)}
	{@render edges(m.review_required_by(), detail.requiredBy, 'requires', true)}
	{@render edges(m.review_confusable(), detail.confusable, 'confusable', true)}

	<h3 class="sub">{m.review_passages()}</h3>
	{#if detail.passages.length === 0}
		<p class="muted">{m.review_passages_none()}</p>
	{:else}
		<ul class="plain stack">
			{#each detail.passages as passage (passage.id)}
				<li>
					<span class="meta">
						{passage.filename}, {m.review_pages({ from: passage.pageFrom, to: passage.pageTo })}
					</span>
					<p class="excerpt">{passage.text}</p>
				</li>
			{/each}
		</ul>
	{/if}

	<h3 class="sub">{m.review_tasks()}</h3>
	{#if detail.tasks.length === 0}
		<p class="muted">{m.review_tasks_none()}</p>
	{:else}
		<ul class="plain stack">
			{#each detail.tasks as task (task.id)}
				<li>
					<span class="meta">
						{task.filename}, {task.label}
						{#if task.role === 'secondary'}<Chip>{m.review_role_secondary()}</Chip>{/if}
					</span>
					<p class="excerpt">{task.text}</p>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<Dialog
	bind:open={removing}
	tone="destructive"
	title={m.review_remove_question({ name: detail.name })}
	confirmLabel={m.review_remove()}
	cancelLabel={m.review_cancel()}
	confirmForm="remove-skill"
	size="dense"
>
	<form id="remove-skill" method="POST" action="?/remove" use:enhance>
		<Input type="hidden" name="skill" value={detail.id} />
	</form>
</Dialog>

<style>
	.panel {
		display: grid;
		gap: 0.75rem;
		min-inline-size: 0;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.chips,
	.actions,
	.findings {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.form {
		display: grid;
		gap: 0.75rem;
		padding-block: 0.5rem;
	}
	.sub {
		font-weight: 700;
		margin-block-start: 0.5rem;
	}
	.plain {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.stack {
		display: grid;
		gap: 0.75rem;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-block-size: 2rem;
	}
	.meta,
	.muted {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.excerpt {
		margin-block-start: 0.25rem;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
</style>
