export interface StoredFile {
	/** The file inside the backup directory. */
	file: string;
	bytes: number;
	/** Of the stored file, so a damaged copy is found before anything is restored. */
	sha256: string;
}

export interface Manifest {
	version: 1;
	name: string;
	createdAt: string;
	encrypted: boolean;
	postgresMajor: number;
	migrationsApplied: number;
	database: StoredFile & {
		/** Rows of every table at the moment of the dump, by `schema.table`. */
		tables: Record<string, number>;
	};
	/** Null when the instance has no storage directory to save. */
	files: (StoredFile & { count: number; totalBytes: number }) | null;
}

export type Counts = Record<string, number>;

export interface CountDifference {
	table: string;
	expected: number | undefined;
	actual: number | undefined;
}

/** The tables whose row counts differ, including tables that exist on only one side. */
export function compareCounts(expected: Counts, actual: Counts): CountDifference[] {
	const names = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
	return names
		.filter((table) => expected[table] !== actual[table])
		.map((table) => ({ table, expected: expected[table], actual: actual[table] }));
}

export function parseManifest(text: string): Manifest {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new Error('the manifest is not JSON');
	}
	const manifest = value as Partial<Manifest> | null;
	if (
		manifest === null ||
		typeof manifest !== 'object' ||
		manifest.version !== 1 ||
		typeof manifest.name !== 'string' ||
		typeof manifest.createdAt !== 'string' ||
		typeof manifest.encrypted !== 'boolean' ||
		typeof manifest.database?.file !== 'string' ||
		typeof manifest.database.sha256 !== 'string' ||
		typeof manifest.database.tables !== 'object'
	) {
		throw new Error('the manifest is not one of this version');
	}
	return manifest as Manifest;
}
