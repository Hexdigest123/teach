import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCourseWithOwner, requestAccountExport, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createFilesystemDriver, type StorageDriver } from '@teach/storage';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobContext } from '../handler';
import { createExportHandler, createExportSweepHandler } from './account-export';

/** The names and the sizes of the entries of a stored zip, read from its central directory. */
function entries(archive: Uint8Array): Map<string, Uint8Array> {
	const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
	const end = archive.length - 22;
	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const files = new Map<string, Uint8Array>();
	for (let index = 0; index < count; index++) {
		const size = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const offset = view.getUint32(at + 42, true);
		const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
		const dataAt =
			offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
		files.set(name, archive.subarray(dataAt, dataAt + size));
		at += 46 + nameLength;
	}
	return files;
}

describe('the export of account data', () => {
	let database: TestDatabase;
	let directory: string;
	let storage: StorageDriver;
	const now = new Date('2026-12-01T10:00:00Z');

	beforeAll(async () => {
		database = await createTestDatabase();
		directory = await mkdtemp(join(tmpdir(), 'teach-export-'));
		storage = createFilesystemDriver(directory);
	});
	afterAll(async () => {
		await database.drop();
		await rm(directory, { recursive: true, force: true });
	});

	const context = (db: TestDatabase['db'], input: unknown, attempt = 1) =>
		({
			db,
			input,
			attempt,
			run: {},
			progress: async () => {},
			commit: () => Promise.resolve(true)
		}) as unknown as JobContext<never>;

	it('packs the rows and the files of the person and nobody else, and expires', async () => {
		const db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Ada', email: 'ada@example.org' })
			.returning();
		const [other] = await db
			.insert(schema.user)
			.values({ name: 'Bob', email: 'bob@example.org' })
			.returning();
		const course = await createCourseWithOwner(db, { ownerId: person!.id, title: 'Own' });
		const sha = 'd'.repeat(64);
		const key = `courses/${course.id}/sources/${sha}/original.pdf`;
		await storage.put(key, new TextEncoder().encode('%PDF own'));
		await db.insert(schema.sourceDocument).values([
			{
				courseId: course.id,
				kind: 'lecture',
				filename: 'Script.pdf',
				mime: 'application/pdf',
				bytes: 8,
				sha256: sha,
				storageKey: key,
				uploadedBy: person!.id
			},
			{
				courseId: course.id,
				kind: 'sheet',
				filename: 'Gone.pdf',
				mime: 'application/pdf',
				bytes: 3,
				sha256: 'e'.repeat(64),
				storageKey: `courses/${course.id}/sources/${'e'.repeat(64)}/original.pdf`,
				uploadedBy: person!.id
			}
		]);

		const { export: request } = await requestAccountExport(db, person!.id);
		const handler = createExportHandler({ storage: () => storage, now: () => now });
		await handler(context(db, { exportId: request.id }));

		const [done] = await db
			.select()
			.from(schema.accountExport)
			.where(eq(schema.accountExport.id, request.id));
		expect(done).toMatchObject({
			status: 'ready',
			storageKey: `exports/${person!.id}/${request.id}.zip`
		});
		expect(done!.expiresAt!.getTime()).toBe(now.getTime() + 7 * 86_400_000);

		const archive = entries(await storage.read(done!.storageKey!));
		expect([...archive.keys()]).toEqual(
			expect.arrayContaining(['manifest.json', 'data/user.json', 'data/course.json'])
		);
		const text = (name: string) => new TextDecoder().decode(archive.get(name));
		expect(JSON.parse(text('data/user.json'))).toHaveLength(1);
		expect(text('data/user.json')).toContain('ada@example.org');
		const everything = [...archive.keys()].map(text).join('\n');
		expect(everything).not.toContain(other!.email);
		const uploads = [...archive.keys()].filter((name) => name.startsWith('files/uploads/'));
		expect(uploads).toHaveLength(1);
		expect(text(uploads[0]!)).toBe('%PDF own');
		const manifest = JSON.parse(text('manifest.json')) as { not_included: unknown[] };
		expect(manifest.not_included).toEqual([expect.objectContaining({ reason: 'missing' })]);

		// A second run of the same job changes nothing.
		await handler(context(db, { exportId: request.id }));

		// The sweep removes it after the week, file and row.
		const sweep = createExportSweepHandler({
			storage: () => storage,
			now: () => new Date(now.getTime() + 8 * 86_400_000)
		});
		await sweep(context(db, { day: '2026-12-09' }));
		expect(await storage.size(done!.storageKey!)).toBeNull();
		expect(await db.select().from(schema.accountExport)).toEqual([]);
	});

	it('marks the request failed after the last try, with a reason word only', async () => {
		const db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Cy', email: 'cy@example.org' })
			.returning();
		const { export: request } = await requestAccountExport(db, person!.id);
		const broken = {
			...storage,
			put: () => Promise.reject(new Error('disk full at /secret/path'))
		} as StorageDriver;
		const handler = createExportHandler({ storage: () => broken, now: () => now });
		await expect(handler(context(db, { exportId: request.id }, 1) as never)).rejects.toThrow();
		let [row] = await db
			.select()
			.from(schema.accountExport)
			.where(eq(schema.accountExport.id, request.id));
		expect(row!.status).toBe('building');
		await expect(handler(context(db, { exportId: request.id }, 3) as never)).rejects.toThrow();
		[row] = await db
			.select()
			.from(schema.accountExport)
			.where(eq(schema.accountExport.id, request.id));
		expect(row).toMatchObject({ status: 'failed', failure: 'build_failed' });
	});
});
