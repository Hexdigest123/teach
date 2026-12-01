<script lang="ts">
	import GameStyleguide from '#lib/components/game/GameStyleguide.svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import ErrorState from '#lib/components/ErrorState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { iconNames } from '#lib/components/icons.ts';
	import Input from '#lib/components/Input.svelte';
	import ItemList from '#lib/components/ItemList.svelte';
	import Link from '#lib/components/Link.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import Pagination from '#lib/components/Pagination.svelte';
	import ProgressBar from '#lib/components/ProgressBar.svelte';
	import RadioGroup from '#lib/components/RadioGroup.svelte';
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import Select from '#lib/components/Select.svelte';
	import Skeleton from '#lib/components/Skeleton.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import Menu from '#lib/components/Menu.svelte';
	import MenuItem from '#lib/components/MenuItem.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import Table from '#lib/components/Table.svelte';
	import Textarea from '#lib/components/Textarea.svelte';
	import type {
		DataColumn,
		DataFilter,
		Notice,
		TableColumn,
		TableSort
	} from '#lib/components/types.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { pageInMemory } from '#lib/table-memory.ts';
	import { finishView, readTableState } from '#lib/table-query.ts';
	import { timeZoneNames } from '#lib/time-zones.ts';
	import { courseColours, roleColours, type RoleColour } from '#lib/theme.ts';
	import type { PageProps } from './$types';
	import AnswerInputs from './AnswerInputs.svelte';
	import PathStyleguide from './PathStyleguide.svelte';

	let { data }: PageProps = $props();

	const hydrated = useHydrated();

	const neutrals = [
		'surface',
		'surface-raised',
		'surface-sunken',
		'line',
		'line-strong',
		'ink-muted',
		'ink'
	];

	const jobs: Record<RoleColour, () => string> = {
		accent: () => m.styleguide_role_accent(),
		correct: () => m.styleguide_role_correct(),
		incorrect: () => m.styleguide_role_incorrect(),
		inconclusive: () => m.styleguide_role_inconclusive(),
		practice: () => m.styleguide_role_practice(),
		check: () => m.styleguide_role_check(),
		streak: () => m.styleguide_role_streak(),
		xp: () => m.styleguide_role_xp(),
		mastered: () => m.styleguide_role_mastered(),
		danger: () => m.styleguide_role_danger()
	};

	const tasks = 11;
	let answered = $state(4);

	// The states that need the page to be interactive are shown with their own state.
	let game = $state('calm');
	let listChoice = $state('de');
	let sound = $state(true);
	let reminders = $state(true);
	// One list for DataTable: its state is in the address, as it is on every screen that uses it.
	type Course = { id: string; title: string; level: string; sources: number };
	const courses: Course[] = [
		{ id: 'c1', title: 'Analysis I', level: 'basic', sources: 12 },
		{ id: 'c2', title: 'Linear algebra', level: 'basic', sources: 9 },
		{ id: 'c3', title: 'Numerical methods', level: 'advanced', sources: 7 },
		{ id: 'c4', title: 'Probability', level: 'basic', sources: 14 },
		{ id: 'c5', title: 'Topology', level: 'advanced', sources: 5 },
		{ id: 'c6', title: 'Algorithms', level: 'advanced', sources: 11 },
		{ id: 'c7', title: 'Statistics', level: 'basic', sources: 8 }
	];
	const courseTable = readTableState(page.url.searchParams, {
		sorts: ['title', 'sources'],
		defaultSort: { column: 'title', direction: 'asc' },
		pageSizes: [5, 10],
		defaultPageSize: 5,
		filters: {
			level: (value: string) => (['basic', 'advanced'].includes(value) ? value : undefined)
		}
	} as const);
	const courseLevel = courseTable.filters.level;
	const courseColumns: DataColumn<Course>[] = [
		{ id: 'title', header: m.ui_sg_dt_col_title(), rowHeader: true, sortable: true },
		{ id: 'level', header: m.ui_sg_dt_col_level(), collapse: true, value: (row) => row.level },
		{
			id: 'sources',
			header: m.ui_sg_dt_col_sources(),
			sortable: true,
			align: 'end',
			collapse: true
		}
	];
	const courseFilters: DataFilter[] = [
		{
			id: 'level',
			label: m.ui_sg_dt_col_level(),
			options: [
				{ value: '', label: m.ui_sg_dt_all() },
				{ value: 'basic', label: 'basic' },
				{ value: 'advanced', label: 'advanced' }
			]
		}
	];
	const coursePage = $derived(
		pageInMemory(
			courses,
			{
				title: { searchText: (row) => row.title, sortValue: (row) => row.title },
				sources: { sortValue: (row) => row.sources }
			},
			{
				q: courseTable.q,
				sort: courseTable.view.sort,
				page: courseTable.page,
				pageSize: courseTable.pageSize,
				filters: courseLevel === '' ? [] : [(row) => row.level === courseLevel]
			}
		)
	);
	const courseView = $derived(finishView(courseTable, coursePage.total, coursePage.page));

	let tableSort = $state<TableSort>({ column: 'email', direction: 'ascending' });
	let dialogOpen = $state(false);
	let destructiveOpen = $state(false);
	let ownOpen = $state(false);
	let notice = $state<Notice | null>(null);
	// The list of the browser needs the page to be interactive, as on the settings page.
	const suggestions = $derived(hydrated.current ? timeZoneNames() : undefined);
	const devices = $derived([m.ui_sg_itemlist_one(), m.ui_sg_itemlist_two()]);
	const noticeTexts: Record<Notice['tone'], () => string> = {
		info: () => m.ui_sg_alert_info(),
		success: () => m.ui_sg_alert_success(),
		warning: () => m.ui_sg_alert_warning(),
		error: () => m.ui_sg_alert_error()
	};
	const noticeButtons: Record<Notice['tone'], () => string> = {
		info: () => m.ui_sg_notices_info(),
		success: () => m.ui_sg_notices_success(),
		warning: () => m.ui_sg_notices_warning(),
		error: () => m.ui_sg_notices_error()
	};
	const tones = ['info', 'success', 'warning', 'error'] as const;

	interface Person {
		email: string;
		role: 'admin' | 'member';
		state: 'pending' | 'accepted' | 'revoked';
	}

	const people: Person[] = [
		{ email: 'ada@example.test', role: 'admin', state: 'pending' },
		{ email: 'grace@example.test', role: 'member', state: 'accepted' },
		{ email: 'mia@example.test', role: 'member', state: 'revoked' }
	];
	const sortedPeople = $derived(
		[...people].sort((a, b) => {
			const key = tableSort.column === 'role' ? 'role' : 'email';
			const order = a[key].localeCompare(b[key]);
			return tableSort.direction === 'ascending' ? order : -order;
		})
	);
	const columns: TableColumn[] = $derived([
		{ id: 'email', header: m.admin_col_address(), rowHeader: true, sortable: true },
		{ id: 'role', header: m.admin_col_role(), sortable: true },
		{ id: 'state', header: m.admin_col_state() },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true }
	]);

	function sortBy(column: string) {
		tableSort = {
			column,
			direction:
				tableSort.column === column && tableSort.direction === 'ascending'
					? 'descending'
					: 'ascending'
		};
	}

	const roleOptions = $derived([
		{ value: 'member', label: m.admin_role_member() },
		{ value: 'admin', label: m.admin_role_admin() }
	]);
	const zoneOptions = [
		{
			label: 'Europe',
			options: [
				{ value: 'Europe/Berlin', label: 'Berlin' },
				{ value: 'Europe/Zurich', label: 'Zurich' }
			]
		},
		{ label: 'Asia', options: [{ value: 'Asia/Tokyo', label: 'Tokyo' }] }
	];
	const gameOptions = $derived([
		{ value: 'full', label: m.ui_sg_radio_full() },
		{ value: 'calm', label: m.ui_sg_radio_calm() },
		{ value: 'off', label: m.ui_sg_radio_off() }
	]);
	const listOptions = $derived([
		{ value: 'de', label: m.ui_sg_radio_list_de() },
		{ value: 'en', label: m.ui_sg_radio_list_en() }
	]);
</script>

<svelte:head>
	<title>{pageTitle(m.styleguide_title())}</title>
</svelte:head>

<PageHeader title={m.styleguide_title()} text={m.styleguide_intro()} />

<section aria-labelledby="type-heading" class="mt-10">
	<h2 id="type-heading" class="text-heading">{m.styleguide_type_heading()}</h2>
	<dl class="mt-4 grid gap-5">
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_display()} · 32–40 px · 800</dt>
			<dd class="text-display">{m.styleguide_type_display_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">
				{m.styleguide_type_heading_role()} · 20–24 px · 700
			</dt>
			<dd class="text-heading">{m.styleguide_type_heading_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_task()} · 18 px · 400</dt>
			<dd class="max-w-prose text-task">{m.styleguide_type_task_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_interface()} · 16 px · 400</dt>
			<dd>{m.styleguide_type_interface_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_caption()} · 14 px · 400</dt>
			<dd class="text-caption text-ink-muted">{m.styleguide_type_caption_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_counter()} · 20–28 px · 900</dt>
			<dd class="text-counter tabular-nums">340</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_code()} · Roboto Mono</dt>
			<dd class="font-mono">np.linalg.eigvalsh(A)</dd>
		</div>
	</dl>
</section>

<section aria-labelledby="palette-heading" class="mt-12">
	<h2 id="palette-heading" class="text-heading">{m.styleguide_palette_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.styleguide_palette_neutrals()}</h3>
	<ul class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
		{#each neutrals as name (name)}
			<li>
				<div
					class="h-14 rounded-control border-2 border-line-strong"
					style:background-color="var(--{name})"
				></div>
				<p class="mt-1 font-mono text-caption text-ink-muted">{name}</p>
			</li>
		{/each}
	</ul>

	<h3 class="mt-8 font-bold">{m.styleguide_palette_roles()}</h3>
	<ul class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-palette="roles">
		{#each roleColours as colour (colour)}
			<li
				class="overflow-hidden rounded-card border-2"
				style:border-color="var(--{colour}-deep)"
				data-colour={colour}
			>
				<div
					class="px-4 py-3 font-bold"
					style:background-color="var(--{colour})"
					style:color="var(--{colour}-ink)"
				>
					<span class="font-mono">{colour}</span>
					<span class="block text-caption font-normal">{m.styleguide_palette_ink_on_fill()}</span>
				</div>
				<div class="px-4 py-3" style:background-color="var(--{colour}-tint)">
					<p class="font-bold" style:color="var(--{colour}-text)">{jobs[colour]()}</p>
					<p class="text-caption text-ink-muted">{m.styleguide_palette_text_on_tint()}</p>
				</div>
			</li>
		{/each}
	</ul>

	<h3 class="mt-8 font-bold">{m.styleguide_palette_courses()}</h3>
	<ul class="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4" data-palette="courses">
		{#each courseColours as colour (colour)}
			<li class="overflow-hidden rounded-card border-2 border-course-deep" data-course={colour}>
				<div class="bg-course px-4 py-3 font-mono font-bold text-course-ink">{colour}</div>
				<div class="bg-course-tint px-4 py-3 text-caption font-bold text-course-text">
					{m.styleguide_palette_text_on_tint()}
				</div>
			</li>
		{/each}
	</ul>
</section>

<section aria-labelledby="controls-heading" class="mt-12">
	<h2 id="controls-heading" class="text-heading">{m.styleguide_controls_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.styleguide_controls_buttons()}</h3>
	<div class="mt-3 flex flex-wrap items-start gap-3">
		<Button>{m.styleguide_button_primary()}</Button>
		<Button variant="secondary">{m.styleguide_button_secondary()}</Button>
		<Button variant="danger">{m.styleguide_button_danger()}</Button>
		<Button variant="quiet">{m.styleguide_button_quiet()}</Button>
		<Button disabled>{m.styleguide_button_disabled()}</Button>
	</div>
	<div class="mt-3 flex flex-wrap items-start gap-2">
		<Button size="dense">{m.styleguide_button_dense()}</Button>
		<Button size="dense" variant="secondary">{m.styleguide_button_dense_secondary()}</Button>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_btn_icons()}</h3>
	<div class="mt-3 flex flex-wrap items-start gap-3">
		<Button icon="plus">{m.ui_sg_btn_invite()}</Button>
		<Button variant="secondary" iconEnd="chevron-down">{m.ui_sg_btn_save()}</Button>
		<Button variant="secondary" icon="close" aria-label={m.ui_sg_btn_close()} />
		<Button href={resolve('/admin')} variant="secondary">{m.ui_sg_btn_link()}</Button>
		<Button size="dense" icon="edit" variant="quiet">{m.ui_sg_btn_save()}</Button>
	</div>
	<div class="mt-3 max-w-sm">
		<Button fullWidth>{m.ui_sg_btn_wide()}</Button>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_states()}</h3>
	<div class="mt-3 grid gap-4 sm:grid-cols-4" data-states="button">
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_default()}</p>
			<Button variant="secondary">{m.ui_sg_btn_save()}</Button>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_focus()}</p>
			<div class="show-focus show-focus-card">
				<Button variant="secondary">{m.ui_sg_btn_save()}</Button>
			</div>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_disabled()}</p>
			<Button variant="secondary" disabled>{m.ui_sg_btn_save()}</Button>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_loading()}</p>
			<Button loading>{m.ui_sg_btn_sending()}</Button>
		</div>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_card()}</h3>
	<div class="mt-3 max-w-sm" data-course="teal">
		<Card tone="course">
			<p class="text-heading">{m.styleguide_card_title()}</p>
			<p class="mt-1 text-ink-muted">{m.styleguide_card_text()}</p>
			<div class="mt-4">
				<Button>{m.styleguide_button_primary()}</Button>
			</div>
		</Card>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_progress()}</h3>
	<div class="mt-3 max-w-xl">
		<ProgressBar total={tasks} done={answered} label={m.styleguide_progress_label()} />
		<p class="mt-2 text-caption text-ink-muted tabular-nums">
			{m.progress_of({ done: answered, total: tasks })}
		</p>
		<div class="mt-3 flex flex-wrap items-start gap-2">
			<Button
				size="dense"
				disabled={!hydrated.current || answered >= tasks}
				onclick={() => (answered += 1)}
			>
				{m.styleguide_progress_next()}
			</Button>
			<Button
				size="dense"
				variant="secondary"
				disabled={!hydrated.current}
				onclick={() => (answered = 0)}
			>
				{m.styleguide_progress_reset()}
			</Button>
		</div>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_chips()}</h3>
	<div class="mt-3 flex flex-wrap items-center gap-2">
		<Chip>{m.styleguide_chip_neutral()}</Chip>
		<Chip tone="check">{m.styleguide_chip_check()}</Chip>
		<Chip tone="practice">{m.styleguide_chip_practice()}</Chip>
		<Chip tone="xp" solid>{m.styleguide_chip_xp()}</Chip>
		<Chip tone="streak" solid>{m.styleguide_chip_streak()}</Chip>
		<Chip tone="mastered" solid>{m.styleguide_chip_mastered()}</Chip>
	</div>
</section>

<section aria-labelledby="fields-heading" class="mt-12">
	<h2 id="fields-heading" class="text-heading">{m.ui_sg_fields_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.ui_sg_fields_text()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="fields">
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_default()}</p>
			<Field label={m.ui_sg_email_label()} hint={m.ui_sg_email_hint()}>
				<Input type="email" name="demo-email" autocomplete="off" />
			</Field>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_focus()}</p>
			<Field label={m.ui_sg_email_label()}>
				<div class="show-focus"><Input type="email" name="demo-focus" autocomplete="off" /></div>
			</Field>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_disabled()}</p>
			<Field label={m.ui_sg_email_label()}>
				<Input type="email" name="demo-disabled" value="ada@example.test" disabled />
			</Field>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_error()}</p>
			<Field label={m.ui_sg_email_label()} error={m.ui_sg_email_error()}>
				<Input type="email" name="demo-error" value="ada.example.test" autocomplete="off" />
			</Field>
		</div>
		<div>
			<Field label={m.ui_sg_code_label()}>
				<Input
					variant="code"
					name="demo-code"
					value="123456"
					inputmode="numeric"
					autocomplete="off"
					maxlength={6}
				/>
			</Field>
		</div>
		<div>
			<Field label={m.ui_sg_suggest_label()} hint={m.ui_sg_suggest_hint()}>
				<Input
					name="demo-suggest"
					value="Europe/Berlin"
					autocomplete="off"
					autocapitalize="none"
					spellcheck={false}
					{suggestions}
					suggestionsLabel={m.ui_sg_suggest_list()}
				/>
			</Field>
		</div>
		<div>
			<Field label={m.ui_sg_select_label()}>
				<Select name="demo-role" options={roleOptions} value="member" />
			</Field>
		</div>
		<div>
			<Field label={m.ui_sg_select_zone_label()}>
				<Select name="demo-zone" options={zoneOptions} value="Europe/Berlin" size="dense" />
			</Field>
		</div>
		<div>
			<Field label={m.ui_sg_select_label()}>
				<Select name="demo-role-off" options={roleOptions} value="admin" disabled />
			</Field>
		</div>
		<div class="sm:col-span-2">
			<Field label={m.ui_sg_note_label()}>
				<Textarea name="demo-note" value={m.ui_sg_note_text()} />
			</Field>
		</div>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_choices()}</h3>
	<div class="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2" data-states="choices">
		<div>
			<Checkbox
				name="demo-reminders"
				label={m.ui_sg_check_label()}
				hint={m.ui_sg_check_hint()}
				bind:checked={reminders}
			/>
			<Checkbox name="demo-unchecked" label={m.ui_sg_check_label()} />
			<Checkbox name="demo-checkbox-off" label={m.ui_sg_check_label()} checked disabled />
			<Checkbox name="demo-checkbox-error" label={m.ui_sg_check_label()} invalid />
		</div>
		<div>
			<Switch
				name="demo-sound"
				label={m.ui_sg_switch_label()}
				hint={m.ui_sg_switch_hint()}
				bind:checked={sound}
			/>
			<Switch name="demo-sound-off" label={m.ui_sg_switch_label()} />
			<Switch name="demo-sound-disabled" label={m.ui_sg_switch_label()} checked disabled />
		</div>
		<div>
			<RadioGroup
				legend={m.ui_sg_radio_list_legend()}
				name="demo-language"
				options={listOptions}
				bind:value={listChoice}
			/>
		</div>
		<div>
			<RadioGroup
				legend={m.ui_sg_radio_legend()}
				name="demo-game"
				options={gameOptions}
				layout="segments"
				bind:value={game}
			/>
			<div class="mt-4">
				<RadioGroup
					legend={m.ui_sg_radio_legend()}
					name="demo-game-error"
					options={gameOptions}
					layout="segments"
					error={m.ui_sg_radio_error()}
				/>
			</div>
			<div class="mt-4">
				<RadioGroup
					legend={m.ui_sg_radio_legend()}
					name="demo-game-disabled"
					options={gameOptions}
					layout="segments"
					value="off"
					disabled
				/>
			</div>
		</div>
	</div>
</section>

<section aria-labelledby="feedback-heading" class="mt-12">
	<h2 id="feedback-heading" class="text-heading">{m.ui_sg_feedback_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.ui_sg_alerts()}</h3>
	<div class="mt-3 grid max-w-2xl gap-3" data-states="alerts">
		<Alert tone="info" live="off">{m.ui_sg_alert_info()}</Alert>
		<Alert tone="success" live="off">{m.ui_sg_alert_success()}</Alert>
		<Alert tone="warning" live="off" title={m.ui_sg_alert_title()}>{m.ui_sg_alert_warning()}</Alert>
		<Alert tone="error" live="off">{m.ui_sg_alert_error()}</Alert>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_skeletons()}</h3>
	<div class="mt-3 max-w-md" data-states="skeleton">
		<Card>
			<div class="flex items-center gap-3">
				<Skeleton variant="circle" />
				<div class="grid flex-1 gap-2">
					<Skeleton width="60%" />
					<Skeleton width="85%" />
				</div>
			</div>
			<div class="mt-4"><Skeleton variant="block" height="3rem" /></div>
		</Card>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_state_empty()}</h3>
	<div class="mt-3 max-w-2xl" data-states="empty">
		<EmptyState icon="mail" title={m.ui_sg_empty_title()} text={m.ui_sg_empty_text()}>
			{#snippet action()}
				<Button size="dense" icon="plus">{m.ui_sg_empty_action()}</Button>
			{/snippet}
		</EmptyState>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_empty_compact()}</h3>
	<div class="mt-3 max-w-2xl" data-states="empty-compact">
		<Card>
			<EmptyState
				compact
				headingLevel={3}
				icon="passkey"
				title={m.ui_sg_empty_title()}
				text={m.ui_sg_empty_text()}
			/>
		</Card>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_disclosure_summary()}</h3>
	<div class="mt-3 max-w-2xl" data-states="disclosure">
		<Disclosure summary={m.ui_sg_disclosure_summary()}>
			<p class="font-mono text-caption break-words text-ink-muted">
				{m.ui_sg_disclosure_text()}
			</p>
		</Disclosure>
	</div>
</section>

<section aria-labelledby="pages-heading" class="mt-12">
	<h2 id="pages-heading" class="text-heading">{m.ui_sg_pages_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.ui_sg_header_display()}</h3>
	<div class="mt-3 max-w-2xl" data-states="page-header">
		<PageHeader level={3} title={m.ui_sg_header_title()} text={m.ui_sg_header_text()} />
	</div>
	<h3 class="mt-6 font-bold">{m.ui_sg_header_admin()}</h3>
	<div class="mt-3 max-w-2xl">
		<PageHeader
			level={3}
			size="heading"
			title={m.ui_sg_header_title()}
			text={m.ui_sg_header_text()}
		/>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_notices()}</h3>
	<div class="mt-3 max-w-2xl" data-states="notices">
		<div class="flex flex-wrap items-start gap-3">
			{#each tones as tone (tone)}
				<Button
					variant="secondary"
					size="dense"
					disabled={!hydrated.current}
					onclick={() => (notice = { tone, text: noticeTexts[tone]() })}
				>
					{noticeButtons[tone]()}
				</Button>
			{/each}
			<Button
				variant="quiet"
				size="dense"
				disabled={!hydrated.current}
				onclick={() => (notice = null)}
			>
				{m.ui_sg_notices_clear()}
			</Button>
		</div>
		<Notices {notice} class="mt-3" />
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_itemlist()}</h3>
	<div class="mt-3 max-w-2xl" data-states="item-list">
		<ItemList label={m.ui_sg_itemlist_label()} items={devices} itemKey={(device: string) => device}>
			{#snippet details(device: string)}
				<p class="font-bold">{device}</p>
				<p class="text-caption text-ink-muted">{m.ui_sg_itemlist_meta()}</p>
			{/snippet}
			{#snippet actions(device: string)}
				<Button variant="secondary" size="dense" disabled={!hydrated.current}>
					{m.settings_passkeys_rename()}
				</Button>
				<Button
					variant="secondary"
					size="dense"
					disabled={!hydrated.current}
					aria-label={`${m.settings_passkeys_remove()}: ${device}`}
				>
					{m.settings_passkeys_remove()}
				</Button>
			{/snippet}
		</ItemList>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_page_skeleton()}</h3>
	<div class="mt-3 max-w-2xl" data-states="page-skeleton">
		<PageSkeleton label={m.ui_sg_page_skeleton()} rows={3} />
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_error_state()}</h3>
	<div class="mt-3 grid max-w-2xl gap-4" data-states="error-state">
		<ErrorState
			level={3}
			title={m.ui_error_failed_title()}
			text={m.ui_error_failed_text()}
			retryLabel={m.ui_error_failed_action()}
			onretry={() => (notice = null)}
			detailsLabel={m.ui_error_details()}
			details={m.ui_error_status_message({ status: 500, message: 'Internal Error' })}
		/>
		<ErrorState
			level={3}
			title={m.ui_error_not_found_title()}
			text={m.ui_error_not_found_text()}
			retryLabel={m.ui_error_not_found_action()}
			href={resolve('/')}
			icon="home"
			detailsLabel={m.ui_error_details()}
			details={m.ui_error_status({ status: 404 })}
		/>
	</div>
</section>

<section aria-labelledby="data-heading" class="mt-12">
	<h2 id="data-heading" class="text-heading">{m.ui_sg_data_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.ui_sg_table_sortable()}</h3>
	<div class="mt-3" data-states="table">
		<Table
			caption={m.ui_sg_table_caption()}
			{columns}
			rows={sortedPeople}
			rowKey={(row: Person) => row.email}
			minWidth="40rem"
			scrollHint={m.ui_table_scroll_hint()}
			sort={tableSort}
			onsort={sortBy}
		>
			{#snippet cell(row: Person, column: TableColumn)}
				{#if column.id === 'email'}
					{row.email}
				{:else if column.id === 'role'}
					{row.role === 'admin' ? m.admin_role_admin() : m.admin_role_member()}
				{:else if column.id === 'state'}
					<Chip tone={row.state === 'pending' ? 'accent' : 'neutral'}>
						{row.state === 'pending'
							? m.admin_state_pending()
							: row.state === 'accepted'
								? m.admin_state_accepted()
								: m.admin_state_revoked()}
					</Chip>
				{:else}
					<Button variant="quiet" size="dense" disabled={!hydrated.current}>
						{m.ui_sg_table_revoke()}
					</Button>
				{/if}
			{/snippet}
		</Table>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_table_dense()}</h3>
	<div class="mt-3 grid gap-4 lg:grid-cols-2" data-states="table-states">
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_loading()}</p>
			<Table
				caption={m.ui_sg_table_caption()}
				{columns}
				rows={[] as Person[]}
				rowKey={(row: Person) => row.email}
				density="dense"
				loading
				loadingLabel={m.ui_loading()}
				skeletonRows={3}
				minWidth="32rem"
				scrollHint={m.ui_table_scroll_hint()}
			>
				{#snippet cell()}{/snippet}
			</Table>
		</div>
		<div>
			<p class="mb-2 text-caption text-ink-muted">{m.ui_sg_state_empty()}</p>
			<Table
				caption={m.ui_sg_table_caption()}
				{columns}
				rows={[] as Person[]}
				rowKey={(row: Person) => row.email}
				density="dense"
			>
				{#snippet cell()}{/snippet}
				{#snippet empty()}
					<EmptyState
						icon="audit"
						title={m.ui_sg_empty_title()}
						text={m.ui_sg_empty_text()}
						headingLevel={4}
					/>
				{/snippet}
			</Table>
		</div>
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_links()}</h3>
	<div class="mt-3 grid max-w-2xl gap-4">
		<SubNav
			size="dense"
			label={m.ui_sg_subnav_label()}
			items={[
				{ href: resolve('/admin/invitations'), label: m.ui_sg_subnav_one(), current: true },
				{ href: resolve('/admin/audit'), label: m.ui_sg_subnav_two(), icon: 'audit' }
			]}
		/>
		<SubNav
			label={m.settings_nav_label()}
			items={[
				{ href: resolve('/settings/profile'), label: m.settings_nav_profile(), current: true },
				{ href: resolve('/settings/passkeys'), label: m.settings_nav_passkeys(), icon: 'passkey' }
			]}
		/>
		<p class="max-w-prose">
			<Link href={resolve('/admin')} variant="inline">{m.ui_sg_link_inline()}</Link>
		</p>
		<div class="flex flex-wrap items-center gap-x-6 gap-y-1">
			<Link href={resolve('/admin/audit')}>{m.ui_sg_subnav_two()}</Link>
			<Link href="https://example.test/help" external externalLabel={m.ui_external_link()}>
				{m.ui_sg_link_external()}
			</Link>
		</div>
		<Pagination
			label={m.ui_sg_pagination_label()}
			labels={{
				first: m.admin_page_first(),
				previous: m.ui_page_previous(),
				next: m.admin_page_next()
			}}
			first={resolve('/admin/audit')}
			previous={resolve('/admin/audit')}
			next={resolve('/admin/audit')}
		/>
	</div>
</section>

<section aria-labelledby="datatable-heading" class="mt-12">
	<h2 id="datatable-heading" class="text-heading">{m.ui_sg_dt_heading()}</h2>
	<div class="mt-4">
		<DataTable
			caption={m.ui_sg_dt_caption()}
			path={resolve('/styleguide')}
			table={courseView}
			columns={courseColumns}
			rows={coursePage.items}
			rowKey={(row: Course) => row.id}
			searchLabel={m.ui_sg_dt_search()}
			filters={courseFilters}
			expandLabel={(row: Course) => m.ui_sg_dt_details_for({ title: row.title })}
		>
			{#snippet cell(row: Course, column: DataColumn<Course>)}
				{#if column.id === 'title'}
					{row.title}
				{:else}
					{row.sources}
				{/if}
			{/snippet}
			{#snippet expanded(row: Course)}
				<p>{m.ui_sg_dt_expanded({ sources: row.sources, level: row.level })}</p>
			{/snippet}
			{#snippet empty()}
				<EmptyState compact headingLevel={3} title={m.ui_sg_empty_title()} />
			{/snippet}
		</DataTable>
	</div>
</section>

<section aria-labelledby="dialog-heading" class="mt-12">
	<h2 id="dialog-heading" class="text-heading">{m.ui_sg_dialog_heading()}</h2>
	<div class="mt-4 flex flex-wrap items-start gap-3">
		<Button variant="secondary" disabled={!hydrated.current} onclick={() => (dialogOpen = true)}>
			{m.ui_sg_dialog_open()}
		</Button>
		<Button
			variant="secondary"
			disabled={!hydrated.current}
			onclick={() => (destructiveOpen = true)}
		>
			{m.ui_sg_dialog_open_destructive()}
		</Button>
		<Button variant="secondary" disabled={!hydrated.current} onclick={() => (ownOpen = true)}>
			{m.ui_sg_dialog_open_own()}
		</Button>
	</div>

	<Dialog
		bind:open={dialogOpen}
		title={m.ui_sg_dialog_title()}
		confirmLabel={m.ui_sg_dialog_confirm()}
		cancelLabel={m.ui_sg_dialog_cancel()}
		onconfirm={() => (dialogOpen = false)}
	>
		<p>{m.ui_sg_dialog_text()}</p>
	</Dialog>
	<Dialog
		bind:open={destructiveOpen}
		tone="destructive"
		title={m.ui_sg_dialog_title_destructive()}
		confirmLabel={m.ui_sg_dialog_confirm_destructive()}
		cancelLabel={m.ui_sg_dialog_cancel()}
		onconfirm={() => (destructiveOpen = false)}
	>
		<p>{m.ui_sg_dialog_text_destructive()}</p>
	</Dialog>
	<Dialog bind:open={ownOpen} size="regular" initialFocus="content" title={m.stepup_title()}>
		<div class="grid gap-4">
			<Button onclick={() => (ownOpen = false)} fullWidth>{m.stepup_code_request()}</Button>
			<Button variant="quiet" onclick={() => (ownOpen = false)}>{m.stepup_cancel()}</Button>
		</div>
	</Dialog>
</section>

<section aria-labelledby="icons-heading" class="mt-12">
	<h2 id="icons-heading" class="text-heading">{m.ui_sg_icons_heading()}</h2>
	<p class="mt-3 max-w-prose text-ink-muted">{m.ui_sg_icons_text()}</p>
	<ul class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" data-states="icons">
		{#each iconNames as name (name)}
			<li
				class="flex items-center gap-2 rounded-control border-2 border-line bg-surface-raised px-3 py-2"
			>
				<Icon {name} size="lg" class="text-accent-text" />
				<span class="font-mono text-caption break-words">{name}</span>
			</li>
		{/each}
	</ul>
	<div class="mt-4 flex items-end gap-4 text-ink">
		<Icon name="passkey" size="sm" />
		<Icon name="passkey" size="md" />
		<Icon name="passkey" size="lg" />
		<Icon name="passkey" size="xl" class="text-accent-text" />
	</div>

	<h3 class="mt-8 font-bold">{m.ui_sg_logo_heading()}</h3>
	<div class="mt-3 flex flex-wrap items-center gap-x-8 gap-y-4" data-states="logo">
		<Logo variant="lockup" size="lg" />
		<Logo variant="lockup" size="md" />
		<Logo variant="lockup" size="sm" />
		<Logo variant="mark" size="md" />
		<Logo variant="wordmark" size="md" />
	</div>
</section>

<section aria-labelledby="menu-heading" class="mt-12">
	<h2 id="menu-heading" class="text-heading">{m.ui_sg_menu_heading()}</h2>
	<div class="mt-4 grid gap-6 sm:grid-cols-2">
		<div class="flex flex-wrap items-center gap-4">
			<Avatar name="Ada Lovelace" size="sm" />
			<Avatar name="Ada Lovelace" size="md" />
			<Avatar name="Ada Lovelace" size="xl" />
			<Avatar size="md" />
		</div>
		<div class="flex flex-wrap items-start gap-3">
			<Menu label={m.shell_account()} value="Ada Lovelace" align="start">
				{#snippet trigger()}
					<Avatar name="Ada Lovelace" size="sm" />
					<span>Ada Lovelace</span>
					<Icon name="chevron-down" size="sm" />
				{/snippet}
				<MenuItem href={resolve('/settings/profile')} icon="user">{m.shell_profile()}</MenuItem>
				<MenuItem href={resolve('/settings')} icon="settings">{m.shell_settings()}</MenuItem>
				<MenuItem icon="trash" disabled>{m.ui_sg_menu_disabled()}</MenuItem>
				<MenuItem icon="sign-out">{m.shell_sign_out()}</MenuItem>
			</Menu>
			<Menu label={m.theme_label()} value={m.theme_light()} icon="theme-light" align="start">
				<MenuItem icon="theme-system" checked={false}>{m.theme_system()}</MenuItem>
				<MenuItem icon="theme-light" checked>{m.theme_light()}</MenuItem>
				<MenuItem icon="theme-dark" checked={false}>{m.theme_dark()}</MenuItem>
			</Menu>
		</div>
	</div>
</section>

<GameStyleguide />

<PathStyleguide />

<section aria-labelledby="content-heading" class="mt-12">
	<h2 id="content-heading" class="text-heading">{m.styleguide_content_heading()}</h2>
	<div class="mt-4 max-w-3xl">
		<Card>
			<RenderedContent html={data.sample} lang={data.language} />
		</Card>
	</div>
</section>

<AnswerInputs />

<style>
	/* The focus ring that a keyboard gives a control, drawn on purpose so that it can be looked at. */
	.show-focus {
		border-radius: var(--radius-control);
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.show-focus-card {
		display: inline-block;
		border-radius: var(--radius-card);
	}
</style>
