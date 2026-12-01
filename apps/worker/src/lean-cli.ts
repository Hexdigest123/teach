import { readFileSync } from 'node:fs';
import { parseEnv } from '@teach/config';
import { addGoldenRun, createDb, getModelSlot, type Db } from '@teach/db';
import {
	compareFormalisers,
	createLeanClient,
	decideGate,
	defaultLeanUrl,
	fingerprintKey,
	goldenSetSchema,
	PROTOCOL_VERSION,
	runGolden,
	tacticSetHash,
	type Candidate,
	type CompareStatement,
	type Fingerprint
} from '@teach/lean';
import {
	createDbStore,
	createGateway,
	effectiveSlot,
	providerKeysFromEnv,
	redisSpendCache,
	type Gateway,
	type GatewayStore
} from '@teach/llm';
import { prompts } from '@teach/prompts';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { createLeanModels } from './handlers/lean-models';
import { recompileStatements } from './lean-upgrade';

// `bun run lean:golden <set.json>`, `bun run lean:compare <candidates.json>` and
// `bun run lean:recompile`: the measurements and the upgrade step of docs/07 and docs/13. They
// talk to the real service (LEAN_URL) and to the real model slots, and cost money; nothing
// runs them by itself.

const usage = `usage:
  lean-cli golden <set.json> [--record]   run the golden set; --record stores the run for the gate
  lean-cli compare <candidates.json>      compare formaliser models on the statements of the file
  lean-cli recompile                      compile every statement and reference proof again`;

const candidatesSchema = z.object({
	statements: z.array(
		z.object({
			id: z.string().min(1),
			statementMd: z.string().min(1),
			referenceProofMd: z.string().nullable().default(null)
		})
	),
	/** Models of the provider that the formaliser slot uses; the slot's own model is always included. */
	models: z.array(z.string().min(1)).default([])
});

function readJson(path: string | undefined): unknown {
	if (!path) throw new Error(usage);
	return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

const providerKeys = () =>
	providerKeysFromEnv(parseEnv(process.env, ['MISTRAL_API_KEY', 'ANTHROPIC_API_KEY']));

/** The model that serves a role: the admin's slot, or the built-in default. */
async function modelOf(db: Db, role: 'formaliser' | 'validator'): Promise<string> {
	return effectiveSlot(role, await getModelSlot(db, role), providerKeys()).model;
}

function gatewayFor(
	db: Db,
	redis: Redis,
	override?: { role: 'formaliser'; model: string }
): Gateway {
	const store = createDbStore({
		db,
		keys: providerKeys(),
		cache: redisSpendCache(redis)
	});
	const wrapped: GatewayStore = override
		? {
				...store,
				resolveSlot: async (role) => {
					const slot = await store.resolveSlot(role);
					return slot && role === override.role ? { ...slot, model: override.model } : slot;
				},
				standings: store.standings.bind(store),
				record: store.record.bind(store)
			}
		: store;
	return createGateway({ store: wrapped });
}

async function fingerprintOf(
	db: Db,
	lean: ReturnType<typeof createLeanClient>
): Promise<Fingerprint> {
	const [engine, formaliser, validator] = await Promise.all([
		lean.version(),
		modelOf(db, 'formaliser'),
		modelOf(db, 'validator')
	]);
	return {
		protocol: PROTOCOL_VERSION,
		lean: engine.lean,
		mathlib: engine.mathlib,
		tactics: tacticSetHash(),
		formaliserModel: formaliser,
		validatorModel: validator,
		prompts: Object.fromEntries(
			Object.values(prompts)
				.filter((prompt) => prompt.id.startsWith('lean.'))
				.map((prompt) => [prompt.id, prompt.version])
		)
	};
}

async function main(argv: string[]): Promise<number> {
	const [command, file, ...flags] = argv;
	if (!command || !['golden', 'compare', 'recompile'].includes(command)) {
		console.error(usage);
		return 2;
	}
	const env = parseEnv(process.env, ['DATABASE_URL', 'REDIS_URL']);
	const handle = createDb(env.DATABASE_URL);
	const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
	redis.on('error', () => {});
	const lean = createLeanClient({
		baseUrl: process.env.LEAN_URL ?? defaultLeanUrl,
		timeoutMs: 180_000
	});
	try {
		const health = await lean.health();
		console.log(`Lean service: kernel ${health.kernel}, isolation ${health.isolation}`);
		if (command === 'recompile') {
			const report = await recompileStatements(handle.db, lean);
			console.log(JSON.stringify(report, null, 2));
			return report.broken.length === 0 ? 0 : 1;
		}
		if (command === 'golden') {
			const set = goldenSetSchema.parse(readJson(file));
			const models = createLeanModels(gatewayFor(handle.db, redis), { entityKind: 'golden_run' });
			const report = await runGolden({ lean, models }, set, health.kernel, {
				onCase: (id, outcome) => console.log(`${id}: ${outcome}`)
			});
			const decision = decideGate(report);
			const fingerprint = await fingerprintOf(handle.db, lean);
			console.log(
				JSON.stringify({ ...report, cases: undefined, fingerprint, gate: decision }, null, 2)
			);
			if (flags.includes('--record')) {
				await addGoldenRun(handle.db, {
					fingerprintKey: fingerprintKey(fingerprint),
					fingerprint: { schema_version: 1, ...fingerprint },
					report: { schema_version: 1, ...report },
					kernel: report.kernel,
					passes: decision.passes,
					reasons: decision.reasons
				});
				console.log(
					'The run is stored. Whether Lean verdicts count is still set by the policy of the course.'
				);
			}
			return decision.passes ? 0 : 1;
		}
		const parsed = candidatesSchema.parse(readJson(file));
		const names = [...new Set([await modelOf(handle.db, 'formaliser'), ...parsed.models])];
		const candidates: Candidate[] = names.map((model) => ({
			name: model,
			models: createLeanModels(gatewayFor(handle.db, redis, { role: 'formaliser', model }), {
				entityKind: 'compare'
			})
		}));
		const statements: CompareStatement[] = parsed.statements;
		console.log(JSON.stringify(await compareFormalisers(lean, candidates, statements), null, 2));
		return 0;
	} finally {
		redis.disconnect();
		await handle.close();
	}
}

process.exitCode = await main(process.argv.slice(2));
