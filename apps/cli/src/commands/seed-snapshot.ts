import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ServerItem } from '@teach/core';
import { listServerItems, setItemStatus } from '@teach/db';
import {
	approveOpenTemplates,
	exportCourseSnapshot,
	importCourseSnapshot,
	suspendIncompleteSkills,
	type CourseSnapshot
} from '@teach/db/seeds';
import {
	DEFAULT_VARIANTS,
	connectServices,
	evaluatePublication,
	generateVariants,
	type FactoryContext
} from '@teach/factory';
import type { ModelGateway } from '@teach/ingest';
import { createFilesystemDriver } from '@teach/storage';
import { flag, text, yesOption, type Command, type OptionValues } from '../command';
import type { Context } from '../context';
import { confirmChange } from '../confirm';
import { Failure, UsageError } from '../errors';
import { printable } from '../format';
import { accountFor, addressArgument } from './shared';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The rows of a snapshot directory; its files lie beside it under `files/`. */
const rowsFile = 'course.json';

const filesOption = {
	type: 'string' as const,
	value: 'dir',
	description:
		'The file storage of the app. Default: STORAGE_DIR, else apps/web/data/storage of the dev server.'
};

/** Where the dev server keeps uploads when STORAGE_DIR is not set, from the repository root. */
const devStorage = 'apps/web/data/storage';

function storageRoot(ctx: Context, values: OptionValues): string {
	const given = text(values, 'files') ?? ctx.processEnv.STORAGE_DIR;
	if (given !== undefined && given !== '') return resolve(given);
	if (existsSync(devStorage)) return resolve(devStorage);
	throw new UsageError('Say where the uploaded files are with --files <dir> or STORAGE_DIR.');
}

export const seedExport: Command = {
	path: ['seed', 'export'],
	summary: 'Write the content of a course into a snapshot directory, to load it elsewhere.',
	usage: '--course <id> --out <dir> [--files <dir>]',
	description: [
		'Writes the content of a course to <dir>/course.json and its uploaded files to <dir>/files:',
		'documents, pages, chunks, tasks, skills and their graph, misconceptions, templates, items and',
		'mock exams. What people did in the course (attempts, states, game), its jobs and its model',
		'calls are left out. A snapshot holds the text of the course material: keep it out of git',
		'(the directory seeds/ is ignored). The directory must be empty or not exist.'
	].join('\n'),
	options: {
		course: { type: 'string', value: 'id', description: 'The course to write.' },
		out: { type: 'string', value: 'dir', description: 'The snapshot directory.' },
		files: filesOption
	},
	positionals: [],
	env: ['DATABASE_URL', 'STORAGE_DIR'],
	async run(ctx, { values }) {
		const courseId = text(values, 'course');
		if (courseId === undefined || !uuid.test(courseId)) {
			throw new UsageError('--course <id> is needed, a course id.');
		}
		const out = text(values, 'out');
		if (out === undefined) throw new UsageError('--out <dir> is needed.');
		const directory = resolve(out);
		if (existsSync(join(directory, rowsFile))) {
			throw new Failure(`${printable(directory)} holds a snapshot already.`);
		}
		const storage = createFilesystemDriver(storageRoot(ctx, values));
		const snapshot = await exportCourseSnapshot(ctx.db(), courseId, ctx.now());
		if (snapshot === undefined) throw new Failure(`There is no course ${courseId}.`);

		mkdirSync(directory, { recursive: true });
		let missing = 0;
		for (const key of snapshot.files) {
			let bytes: Uint8Array;
			try {
				bytes = await storage.read(key);
			} catch {
				missing += 1;
				continue;
			}
			const path = join(directory, 'files', key);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, bytes);
		}
		writeFileSync(join(directory, rowsFile), JSON.stringify(snapshot));
		const counts = Object.entries(snapshot.tables)
			.filter(([, rows]) => rows.length > 0)
			.map(([table, rows]) => `${table} ${rows.length}`)
			.join(', ');
		ctx.out(`Wrote "${printable(snapshot.course.title)}": ${counts}.`);
		ctx.out(
			`${snapshot.files.length - missing} files${missing > 0 ? `, ${missing} missing in storage` : ''}.`
		);
		return 0;
	}
};

/**
 * Whether the expected answer of an item fits what its task shows: a choice names one of its
 * options (several only when the task lets the learner pick several), an ordering lists every
 * piece once, gaps have one value each. Templates the gates have not passed make items that fail
 * this, and a learner could never answer them.
 */
export function fitsLayout(item: ServerItem): boolean {
	const expected = (item.key.checkerSpec as { expected?: unknown }).expected;
	const ids = (list: { id: string }[] | undefined) => (list ?? []).map((entry) => entry.id);
	switch (item.answerType) {
		case 'choice': {
			const options = ids(item.choices?.options);
			// One option is a string; several need a task that lets the learner pick several.
			if (item.choices?.multiple !== true) {
				return typeof expected === 'string' && options.includes(expected);
			}
			return (
				Array.isArray(expected) &&
				expected.length > 0 &&
				expected.every((id) => options.includes(id as string))
			);
		}
		case 'ordering': {
			const pieces = ids(item.choices?.pieces);
			return (
				Array.isArray(expected) &&
				expected.length === pieces.length &&
				new Set(expected).size === pieces.length &&
				pieces.every((id) => expected.includes(id))
			);
		}
		case 'gaps': {
			const gaps = item.choices?.gaps ?? [];
			return (
				gaps.length > 0 &&
				Array.isArray(expected) &&
				expected.length === gaps.length &&
				expected.every((value) => typeof value === 'string' && value.trim() !== '')
			);
		}
		case 'math':
		case 'matrix':
			return expected !== undefined && expected !== null;
		case 'set':
			return Array.isArray(expected) && expected.length > 0;
		default:
			// Judged by a rubric, by tests or by a model, not by an expected answer.
			return true;
	}
}

/** The kinds whose expected answer the verifier can check against itself. */
const selfChecked = new Set(['choice', 'ordering', 'gaps', 'math', 'matrix', 'set']);

/** A gateway that refuses: making a course playable asks no model. */
const noModels: ModelGateway = {
	generateObject: () => Promise.reject(new Error('The seed asks no model.')),
	embed: () => Promise.reject(new Error('The seed asks no model.'))
};

async function mapLimit<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const item = items[next++]!;
			await run(item);
		}
	});
	await Promise.all(workers);
}

export const seedImport: Command = {
	path: ['seed', 'import'],
	summary: 'Load a course snapshot for an account and make it ready to study.',
	usage: '<dir> --owner <email> [--title <text>] [--as-is] [--files <dir>] [--yes]',
	description: [
		'Creates the course of a snapshot directory (see seed export) under new ids; the account',
		'becomes its owner and only member, and the files are copied into the storage.',
		'',
		'Unless --as-is is given, the course is then made ready to study without asking any model:',
		'every template that was not rejected is approved, even one the gates have not passed, the',
		'runner and the verifier make its variants, tasks that cannot be answered are suspended and',
		'so are the tasks of skills that cannot be practised, and the course is published whatever',
		'its coverage. This is for trying the app with real material, not for learners: unchecked',
		'templates can be wrong. Needs the runner and the verifier. Then give it learners with',
		'`bun run seed:learners --course <id of the new course>`.'
	].join('\n'),
	options: {
		owner: { type: 'string', value: 'email', description: 'The account that owns the course.' },
		title: { type: 'string', value: 'text', description: 'Another title for the course.' },
		'as-is': {
			type: 'boolean',
			description: 'Load the course as it was exported, without approving or making variants.'
		},
		files: filesOption,
		yes: yesOption
	},
	positionals: ['dir'],
	requiredPositionals: 1,
	env: (values) =>
		flag(values, 'as-is')
			? ['DATABASE_URL', 'STORAGE_DIR']
			: ['DATABASE_URL', 'STORAGE_DIR', 'RUNNER_URL', 'VERIFIER_URL'],
	async run(ctx, { values, positionals }) {
		const directory = resolve(positionals[0]!);
		const owner = text(values, 'owner');
		if (owner === undefined) throw new UsageError('--owner <email> is needed.');
		const person = await accountFor(ctx, addressArgument(owner));
		const asIs = flag(values, 'as-is');
		let snapshot: CourseSnapshot;
		try {
			snapshot = JSON.parse(readFileSync(join(directory, rowsFile), 'utf8')) as CourseSnapshot;
		} catch {
			throw new Failure(`${printable(directory)} holds no readable ${rowsFile}.`);
		}
		const storage = createFilesystemDriver(storageRoot(ctx, values));
		const title = text(values, 'title');
		await confirmChange(
			ctx,
			[
				`create the course "${printable(title ?? snapshot.course.title)}" for ${person.email} with ${snapshot.files.length} files`,
				...(asIs
					? []
					: ['approve every template that was not rejected and make its variants with the runner'])
			],
			{ yes: flag(values, 'yes') }
		);

		const db = ctx.db();
		const imported = await importCourseSnapshot(db, snapshot, {
			ownerId: person.id,
			...(title === undefined ? {} : { title })
		});
		let missing = 0;
		for (const { from, to } of imported.files) {
			try {
				await storage.put(to, readFileSync(join(directory, 'files', from)));
			} catch {
				missing += 1;
			}
		}
		const courseId = imported.courseId;
		ctx.out(`Created course ${courseId} with ${imported.files.length - missing} files.`);
		if (missing > 0) ctx.err(`${missing} files were not in the snapshot.`);
		if (asIs) return 0;

		const { approved, templateIds } = await approveOpenTemplates(db, courseId);
		const course = snapshot.tables.course[0] as { locale?: string };
		const ctxFactory: FactoryContext = {
			db,
			courseId,
			locale: course.locale === 'en' ? 'en' : 'de',
			userId: person.id,
			jobRunId: null,
			gateway: noModels,
			ports: await connectServices({
				verifierUrl: ctx.env.VERIFIER_URL ?? 'http://127.0.0.1:8001',
				runnerUrl: ctx.env.RUNNER_URL ?? 'http://127.0.0.1:8002'
			}),
			enqueue: () => Promise.resolve({ outcome: 'done' as const }),
			clock: () => ctx.now().getTime()
		};
		const totals = { templates: 0, withItems: 0, items: 0, failed: 0 };
		await mapLimit(templateIds, 8, async (id) => {
			totals.templates += 1;
			try {
				const report = await generateVariants(ctxFactory, id, DEFAULT_VARIANTS);
				if (report !== undefined && report.total > 0) totals.withItems += 1;
				totals.items += report?.created ?? 0;
			} catch {
				totals.failed += 1;
			}
		});
		// An item whose expected answer does not fit its task, or that its own checker refuses,
		// could never be answered: it is suspended, so that the composer does not plan it.
		let suspended = 0;
		const active = await listServerItems(db, courseId, { status: 'active', includeHeldout: true });
		await mapLimit(active, 8, async (item) => {
			let fits = fitsLayout(item);
			if (fits && selfChecked.has(item.answerType)) {
				const spec = item.key.checkerSpec;
				const expected = (spec as { expected?: unknown }).expected;
				const outcome = await ctxFactory.ports.verifier.check(spec, expected as never);
				fits = outcome.verdict === 'correct';
			}
			if (!fits) {
				await setItemStatus(db, item.id, 'suspended');
				suspended += 1;
			}
		});
		// A skill left without a check, or with too little to practise, would open empty sessions.
		const incomplete = await suspendIncompleteSkills(db, courseId);
		const coverage = await evaluatePublication(db, courseId, { activate: false });
		// A seed is for trying the app: it is published whatever its coverage.
		await evaluatePublication(db, courseId, { threshold: Number.EPSILON });
		ctx.out(
			`Approved ${approved} templates; ${totals.withItems} of ${totals.templates} have tasks, ${totals.items} tasks made${totals.failed > 0 ? `, ${totals.failed} templates failed` : ''}.`
		);
		ctx.out(
			`Suspended ${suspended} tasks that could not be answered, and the ${incomplete.items} tasks of ${incomplete.skills} skills that could not be practised.`
		);
		ctx.out(
			`Published with ${Math.round(coverage.coverage * 100)}% coverage (${coverage.covered.length} skills covered, ${coverage.uncovered.length} not; a real course needs ${Math.round(coverage.threshold * 100)}%).`
		);
		ctx.out(`Open it at /courses/${courseId}`);
		ctx.out(`Give it learners with: bun run seed:learners --course ${courseId}`);
		return 0;
	}
};
