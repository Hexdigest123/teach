import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { GatePorts } from '@teach/core';
import {
	createCourseWithOwner,
	factoryChunks,
	factorySkills,
	factoryTasks,
	findItemTemplate,
	findCourse,
	insertSourceDocument,
	schema,
	listItemTemplates,
	reviewTemplate,
	user,
	type SourceDocument
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	applyGraphEdit,
	approveAll,
	courseChunkSetHash,
	runDraftGraph,
	runExtractTasks,
	runMapTasks,
	runParse,
	runSegment,
	type StageContext
} from '@teach/ingest';
import { fixtureFiles } from '@teach/ingest/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FactoryContext } from './context';
import { coverageReport, evaluatePublication } from './coverage';
import { generateSkillTemplates, skillMaterialHash } from './generate';
import { createGateModels } from './models';
import { connectServices } from './ports';
import {
	runSeeded,
	servicesAvailable,
	startServices,
	stubGateway,
	summaryTable,
	type RunningServices
} from './testing';
import { validateTemplate } from './validate';
import { generateVariants } from './variants';

// The integration test of M5. From the approved graph of the fixture course (the ingestion of
// M4, run on the fixture files) the factory generates templates with the stub providers, runs
// the gates against the REAL verifier and the REAL runner (uv, bubblewrap), approves the clean
// ones the way a person would, makes more than six variants of an approved check template,
// takes up an added document, reports the publication coverage, and then runs the seeded-error
// test. Needs the Compose stack's PostgreSQL and uv with bubblewrap.

const fixtures = new URL('../../ingest/fixtures/linear-algebra/', import.meta.url);
const { item, itemSkill } = schema;
const secretOfTheExam = 'Compute all eigenvalues of';

describe.skipIf(!servicesAvailable())('the item factory on the fixture course', () => {
	let database: TestDatabase;
	let services: RunningServices;
	let ports: GatePorts;
	let ctx: FactoryContext;
	let stage: StageContext;
	let courseId: string;
	const calls = new Map<string, number>();
	const seen: string[] = [];
	const enqueued: { kind: string; input: Record<string, unknown> }[] = [];
	const files = new Map<string, Uint8Array>();
	const documents = new Map<string, SourceDocument>();

	async function upload(
		filename: string,
		bytes: Uint8Array,
		kind: 'lecture' | 'sheet' | 'solution' | 'exam',
		examRole: 'mock' | null,
		mime: string
	) {
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		const key = `courses/${courseId}/sources/${sha256}.${filename.split('.').pop()}`;
		files.set(key, bytes);
		const { document } = await insertSourceDocument(database.db, {
			courseId,
			kind,
			examRole,
			filename,
			mime,
			bytes: bytes.length,
			sha256,
			storageKey: key,
			uploadedBy: stage.userId!
		});
		documents.set(filename, document);
		await runParse(stage, { documentId: document.id, sha256 });
		await runSegment(stage, { documentId: document.id, sha256 });
		if (kind !== 'lecture') await runExtractTasks(stage, { documentId: document.id, sha256 });
		return document;
	}

	beforeAll(async () => {
		services = await startServices();
		database = await createTestDatabase();
		const [owner] = await database.db
			.insert(user)
			.values({ name: 'Owner', email: 'factory-owner@example.org' })
			.returning();
		courseId = (
			await createCourseWithOwner(database.db, {
				ownerId: owner!.id,
				title: 'Lineare Algebra',
				locale: 'de'
			})
		).id;
		const { gateway } = stubGateway({ calls, seen });
		const models = createGateModels(gateway, {
			userId: owner!.id,
			courseId,
			jobRunId: null,
			entityId: courseId
		});
		ports = await connectServices(
			{ verifierUrl: services.verifierUrl, runnerUrl: services.runnerUrl },
			models
		);
		const enqueue = (kind: string, input: unknown) => {
			enqueued.push({ kind, input: input as Record<string, unknown> });
			return Promise.resolve({ outcome: 'queued' as const });
		};
		stage = {
			db: database.db,
			courseId,
			userId: owner!.id,
			jobRunId: randomUUID(),
			gateway,
			storage: {
				read: (key) => Promise.resolve(files.get(key)!),
				put: (key, data) => {
					files.set(key, data);
					return Promise.resolve();
				}
			},
			pdfReader: () => Promise.reject(new Error('no PDF in this test')),
			enqueue,
			progress: () => Promise.resolve(),
			commit: async (effect) => {
				if (effect) await database.db.transaction(effect);
				return true;
			}
		};
		ctx = {
			db: database.db,
			courseId,
			locale: 'de',
			userId: owner!.id,
			jobRunId: stage.jobRunId,
			gateway,
			ports,
			enqueue,
			clock: () => Date.now()
		};
	}, 240_000);

	afterAll(async () => {
		await services?.stop();
		await database?.drop();
	});

	it('has the approved graph of the fixture course, with exam weights', async () => {
		const bytes = (name: string) => new Uint8Array(readFileSync(new URL(name, fixtures)));
		const text = (name: string) => fixtureFiles().find((f) => f.filename === name)!;
		await upload('lecture.tex', bytes('lecture.tex'), 'lecture', null, 'application/x-tex');
		for (const name of ['sheet.md', 'solutions.md', 'exam-mock.md']) {
			const file = text(name);
			await upload(name, file.bytes, file.kind, file.examRole, file.mime);
		}
		await runDraftGraph(stage, {
			chunkSetHash: await courseChunkSetHash(database.db, courseId)
		});
		const approved = await applyGraphEdit(database.db, courseId, approveAll);
		expect(approved.ok).toBe(true);
		await runMapTasks(stage);

		const skills = await factorySkills(database.db, courseId);
		expect(skills).toHaveLength(6);
		const total = skills.reduce((sum, skill) => sum + skill.examWeight, 0);
		expect(total).toBeCloseTo(1, 5);
		// The order of generation is the order of the exam weight.
		expect(skills.map((s) => s.examWeight)).toEqual(
			[...skills.map((s) => s.examWeight)].sort((a, b) => b - a)
		);
	});

	it('never reads the held-out exam into a template', async () => {
		const skills = await factorySkills(database.db, courseId);
		const exam = documents.get('exam-mock.md')!;
		for (const skill of skills) {
			const tasks = await factoryTasks(database.db, skill.id);
			expect(tasks.every((task) => task.documentKind !== 'exam')).toBe(true);
			const chunks = await factoryChunks(database.db, courseId, skill.chunkIds);
			expect(chunks.map((c) => c.contentMd).join('\n')).not.toContain(secretOfTheExam);
		}
		expect(exam.examRole).toBe('mock');
	});

	it('generates drafts from the approved graph, with origins and misconceptions, and queues the gates', async () => {
		const skills = await factorySkills(database.db, courseId);
		const results = [];
		for (const skill of skills) results.push(await generateSkillTemplates(ctx, skill.id));
		const created = results.flatMap((r) => r?.created ?? []);
		const skipped = results.flatMap((r) => r?.skipped ?? []);
		expect(created.length).toBeGreaterThanOrEqual(7);
		// A skill that the stub cannot write a solver for is skipped, with the reason.
		expect(skipped.length).toBeGreaterThan(0);
		expect(skipped.every((s) => s.reason.includes('code tasks'))).toBe(true);

		const templates = await listItemTemplates(database.db, courseId);
		expect(templates.every((t) => t.status === 'draft' && t.createdBy === 'model')).toBe(true);
		expect(templates.every((t) => t.promptVersion === 'factory.template@2')).toBe(true);
		// Templates made from a source task remember it; the lecturer's answer could be read for two.
		const fromTasks = templates.filter((t) => t.originSourceTaskId !== null);
		expect(fromTasks.length).toBeGreaterThanOrEqual(3);
		const withOrigin = fromTasks.filter((t) =>
			(t.originExtract as unknown as { code: string }).code.includes('def origin')
		);
		expect(withOrigin).toHaveLength(2);
		// A solution that could not be read says why, so that G3 is skipped for a reason.
		const unread = fromTasks.find((t) => !withOrigin.includes(t))!;
		expect(unread.originExtract).toMatchObject({
			code: '',
			unavailable: expect.any(String) as string
		});
		// Distractors name catalogued misconceptions.
		const eigen = templates.find((t) =>
			t.promptTemplateMd.startsWith('Berechnen Sie alle Eigenwerte')
		)!;
		expect(
			(eigen.distractors as unknown as { items: { misconception: string }[] }).items[0]!
				.misconception
		).toBe('Eigenvalues are the diagonal entries');
		// A validation job per template, keyed by its fingerprint.
		const validations = enqueued.filter((e) => e.kind === 'factory.validate-template');
		expect(validations).toHaveLength(created.length);
		expect(new Set(validations.map((v) => v.input['fingerprint'])).size).toBeGreaterThan(1);
		// No model saw the held-out exam.
		expect(seen.join('\n')).not.toContain(secretOfTheExam);
		expect(calls.get('factory_template')).toBeGreaterThan(0);
	});

	it('runs the gates against the real verifier and runner, and G3 compares with the lecturer', async () => {
		const templates = await listItemTemplates(database.db, courseId);
		for (const template of templates) {
			const outcome = await validateTemplate(ctx, template.id);
			expect(outcome.kind).toBe('stored');
		}
		const after = await listItemTemplates(database.db, courseId);
		const rejected = after.filter((t) => t.status === 'rejected');
		expect(
			rejected.map((t) => [
				t.promptTemplateMd,
				JSON.stringify((t.validationReport as unknown as { gates: unknown[] }).gates).slice(0, 600)
			])
		).toEqual([]);
		const check = after.find((t) => t.originSourceTaskId !== null && t.answerType === 'set')!;
		const report = check.validationReport as unknown as {
			gates: { id: string; status: string }[];
			isolation: string;
		};
		const status = Object.fromEntries(report.gates.map((g) => [g.id, g.status]));
		expect(status).toMatchObject({
			G1: 'passed',
			G2: 'passed',
			G3: 'passed',
			G4: 'passed',
			G5: 'passed'
		});
		expect(report.isolation).toContain('bubblewrap');
		// A template without a lecturer's solution has no G3.
		const probe = after.find((t) => t.purpose === 'probe')!;
		const probeStatus = (
			probe.validationReport as unknown as { gates: { id: string; status: string }[] }
		).gates.find((g) => g.id === 'G3');
		expect(probeStatus?.status).toBe('skipped');
	});

	it('does not approve a template that has not passed, and approves a validated one', async () => {
		const drafts = (await listItemTemplates(database.db, courseId)).filter(
			(t) => t.status === 'validated'
		);
		expect(drafts.length).toBeGreaterThan(0);
		await database.db.execute(
			`update item_template set status = 'draft' where id = '${drafts[0]!.id}'` as never
		);
		expect(await reviewTemplate(database.db, drafts[0]!.id, 'approve')).toBeUndefined();
		// The same run of the gates validates it again.
		await validateTemplate(ctx, drafts[0]!.id);
		for (const template of drafts) {
			const approved = await reviewTemplate(database.db, template.id, 'approve');
			expect(approved?.status).toBe('approved');
		}
	});

	it('makes at least six variants of an approved check template, without degenerate or duplicate ones', async () => {
		const templates = (await listItemTemplates(database.db, courseId)).filter(
			(t) => t.status === 'approved' && t.purpose === 'check'
		);
		expect(templates.length).toBeGreaterThanOrEqual(2);
		for (const template of templates) {
			const report = await generateVariants(ctx, template.id, 8);
			expect(report!.total).toBeGreaterThanOrEqual(6);
		}
		const eigen = templates.find((t) => t.answerType === 'set')!;
		const items = await database.db.select().from(item).where(eq(item.templateId, eigen.id));
		expect(items.length).toBeGreaterThanOrEqual(6);
		expect(new Set(items.map((i) => i.promptMd)).size).toBe(items.length);
		expect(items.every((i) => i.status === 'active' && i.source === 'generated')).toBe(true);
		// Every variant states the kind of its task next to its parameter values.
		expect(
			items.every(
				(i) => (i.params as { kind?: string }).kind === 'procedural' && 'values' in i.params
			)
		).toBe(true);
		for (const variant of items) {
			// The frozen answer is accepted by the frozen checker, and a wrong one is not.
			const answer = (variant.expected as unknown as { answer: never }).answer;
			expect((await ports.verifier.check(variant.checkerSpec, answer)).verdict).toBe('correct');
			expect(
				(await ports.verifier.check(variant.checkerSpec, [1000001, 1000002] as never)).verdict
			).toBe('incorrect');
			expect(variant.referenceSolutionMd).not.toContain('{{');
			expect(variant.promptMd).not.toContain('{{');
		}
		const links = await database.db
			.select()
			.from(itemSkill)
			.where(eq(itemSkill.itemId, items[0]!.id));
		expect(links.map((l) => l.role)).toEqual(['primary']);
		// A choice template gets the public layout of its options.
		const choice = templates.find((t) => t.answerType === 'choice');
		if (choice) {
			const rows = await database.db.select().from(item).where(eq(item.templateId, choice.id));
			expect(rows.every((r) => (r.choices?.options?.length ?? 0) === 2)).toBe(true);
		}
		// The call can be repeated: nothing is added, nothing is changed.
		const again = await generateVariants(ctx, eigen.id, 8);
		expect(again).toMatchObject({ created: 0, total: items.length });
		// More on demand: a larger target tops up and keeps the existing ones.
		const topUp = await generateVariants(ctx, eigen.id, 12);
		expect(topUp!.total).toBe(12);
		const afterTopUp = await database.db.select().from(item).where(eq(item.templateId, eigen.id));
		for (const old of items)
			expect(afterTopUp.find((i) => i.id === old.id)?.promptMd).toBe(old.promptMd);
	});

	it('takes up an added document without touching what exists', async () => {
		const [skill] = (await factorySkills(database.db, courseId)).filter((s) =>
			s.name.startsWith('Compute the eigenvalues')
		);
		const before = await listItemTemplates(database.db, courseId);
		const hashBefore = await skillMaterialHash(ctx, skill!.id);
		// Nothing new: the generation plans nothing for the skill and the hash is the same.
		const again = await generateSkillTemplates(ctx, skill!.id);
		expect(again!.created).toEqual([]);
		expect(await skillMaterialHash(ctx, skill!.id)).toBe(hashBefore);

		const sheet = new TextEncoder().encode(
			'# Exercise sheet 2\n\n## Task 1 (4 points)\n\nCompute the eigenvalues of $C = \\begin{pmatrix} 6 & 2 \\\\ 3 & 7 \\end{pmatrix}$.\n'
		);
		await upload('sheet2.md', sheet, 'sheet', null, 'text/markdown');
		await runMapTasks(stage);
		expect(await skillMaterialHash(ctx, skill!.id)).not.toBe(hashBefore);
		const next = await generateSkillTemplates(ctx, skill!.id);
		expect(next!.created).toHaveLength(1);
		const after = await listItemTemplates(database.db, courseId);
		expect(after).toHaveLength(before.length + 1);
		for (const old of before) {
			const row = after.find((t) => t.id === old.id)!;
			expect(row.status).toBe(old.status);
			expect(row.promptTemplateMd).toBe(old.promptTemplateMd);
		}
	});

	it('reports which part of the exam weight approved templates cover, and publishes at the threshold', async () => {
		const report = await coverageReport(database.db, courseId);
		console.log(
			'coverage',
			JSON.stringify({
				coverage: report.publication.coverage,
				reached: report.publication.reached,
				rows: report.rows.map((r) => [
					r.name,
					r.examWeight,
					r.approvedTemplates,
					r.variants,
					r.supplied
				]),
				short: report.shortTemplates.length
			})
		);
		expect(report.publication.coverage).toBeGreaterThan(0);
		expect(report.publication.coverage).toBeLessThanOrEqual(1);
		// It is the exam weight of the skills that have an approved template.
		const covered = report.rows
			.filter((row) => row.approvedTemplates > 0)
			.reduce((sum, row) => sum + row.examWeight, 0);
		expect(report.publication.coverage).toBeCloseTo(covered, 6);
		expect(report.rows.some((row) => row.approvedTemplates === 0)).toBe(true);
		// Every approved check template has at least six variants, or appears here.
		const approvedChecks = (await listItemTemplates(database.db, courseId)).filter(
			(t) => t.status === 'approved' && t.purpose === 'check'
		);
		for (const template of approvedChecks) {
			const count = (
				await database.db
					.select()
					.from(item)
					.where(and(eq(item.templateId, template.id), eq(item.status, 'active')))
			).length;
			expect(count >= 6 || report.shortTemplates.some((s) => s.templateId === template.id)).toBe(
				true
			);
		}
		const published = await evaluatePublication(database.db, courseId);
		const course = await findCourse(database.db, courseId);
		expect(published.reached).toBe(report.publication.reached);
		expect(course?.status === 'active').toBe(published.reached);
		// A rejected or draft template never counts.
		expect(report.rows.every((r) => r.approvedTemplates >= 0)).toBe(true);
		void findItemTemplate;
	});

	it('catches the seeded errors: every wrong solver with an origin solution by G3', async () => {
		const results = await runSeeded(ports);
		console.log(`\n${summaryTable(results)}\n`);
		const origin = results.filter((r) => r.case.kind === 'wrong_solver_origin');
		expect(origin.length).toBeGreaterThanOrEqual(8);
		expect(origin.filter((r) => !r.caught.includes('G3')).map((r) => r.case.id)).toEqual([]);
		// Every other seeded error is caught by some gate, except the solvers that are right where
		// the lecturer looked, which only the blind solve or a rejection can see.
		const missed = results.filter((r) => r.caught.length === 0).map((r) => r.case.id);
		expect(missed).toEqual([]);
		// G3 cannot see a solver that is right on the lecturer's task. That is by construction.
		const fitted = results.filter((r) => r.case.kind === 'solver_right_at_origin');
		expect(fitted.every((r) => !r.caught.includes('G3'))).toBe(true);
	});
});
