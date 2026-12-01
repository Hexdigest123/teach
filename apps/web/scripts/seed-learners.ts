// Simulated learners with weeks of history in a course: `bun run seed:learners -- --course <id>`.
// See src/lib/server/seed/learners.ts. Needs the database and the verifier; asks no model.
import { parseArgs } from 'node:util';
import { createDb, findUserByEmail } from '@teach/db';
import { createVerifierClient, defaultVerifierUrl } from '@teach/verify';
import { RunnerClient } from '@teach/verify/runner';
import { SeedRefused, defaultPersonas, simulateLearners } from '../src/lib/server/seed/learners.ts';

const usage =
	'usage: seed-learners --course <id> [--owner <email>] [--days <n>] [--exam-in <days>] [--seed <n>]';

const { values } = parseArgs({
	options: {
		course: { type: 'string' },
		owner: { type: 'string' },
		days: { type: 'string', default: '28' },
		'exam-in': { type: 'string', default: '21' },
		seed: { type: 'string', default: '1' }
	}
});
const courseId = values.course;
if (courseId === undefined || !/^[0-9a-f-]{36}$/i.test(courseId)) {
	console.error(usage);
	process.exit(2);
}
const days = Number(values.days);
const examInDays = Number(values['exam-in']);
const seed = Number(values.seed);
if (![days, examInDays, seed].every(Number.isInteger) || days < 1 || examInDays < 1) {
	console.error(usage);
	process.exit(2);
}
const url = process.env.DATABASE_URL;
if (url === undefined) {
	console.error('DATABASE_URL is not set.');
	process.exit(2);
}

const handle = createDb(url);
try {
	const members = [];
	if (values.owner !== undefined) {
		const owner = await findUserByEmail(handle.db, values.owner.trim().toLowerCase());
		if (owner === undefined) throw new Error(`There is no account for ${values.owner}.`);
		members.push({
			id: owner.id,
			persona: {
				ability: 0.75,
				diligence: 0.8,
				dailyMinutes: 20,
				extraPractice: 0.3,
				curiosity: 0.6,
				startDaysAgo: days,
				hourUtc: 19,
				board: true
			}
		});
	}
	const report = await simulateLearners(
		{
			db: handle.db,
			check: {
				verifier: createVerifierClient({
					baseUrl: process.env.VERIFIER_URL ?? defaultVerifierUrl
				}),
				runner: new RunnerClient({ baseUrl: process.env.RUNNER_URL ?? 'http://127.0.0.1:8002' })
			},
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		},
		{
			courseId,
			personas: defaultPersonas.map((persona) => ({
				...persona,
				startDaysAgo: Math.min(persona.startDaysAgo, days)
			})),
			members,
			examInDays,
			seed,
			log: (line) => console.error(line)
		}
	);
	for (const learner of report.learners) {
		console.log(
			`${learner.id}: ${learner.days} days, ${learner.sessions} sessions, ${learner.answers} answers, ${learner.right} right`
		);
	}
} catch (caught) {
	if (!(caught instanceof SeedRefused)) throw caught;
	console.error(caught.message);
	process.exitCode = 1;
} finally {
	await handle.close();
}
