import { error } from '@sveltejs/kit';
import {
	chooseValidationProbes,
	chosenMisconceptions,
	confirmationOrder,
	diagnosisOptionsOf,
	makeGraph,
	MAX_PROBES,
	probeAnswerOf,
	replayDiagnosis,
	selectProbe,
	stopReason,
	seedOfText,
	summariseDiagnosis,
	type DiagnosisOptions,
	type PolicyParams,
	type ProbeAnswer,
	type RequiresEdge,
	type SkillGraph,
	type StopReason,
	type ValidationKind
} from '@teach/core';
import {
	endStudySession,
	findLatestSessionOfMode,
	findServerItem,
	findSessionItemAttempt,
	findStudySession,
	listApprovedRequires,
	listMisconceptionLabels,
	listAttemptedItemIds,
	listItemUses,
	listSessionAttempts,
	listSkillStates,
	listSkills,
	loadCourseSnapshot,
	rebuildSkillStates,
	setSessionPlan,
	startStudySession,
	type Attempt,
	type ItemUse,
	type Skill,
	type StudySession
} from '@teach/db';
import { loadPolicyParams } from './policy.ts';
import { countSessionInGame } from '../game/count.ts';
import { memberMayDo } from '../courses/access.ts';
import { studiedCourse } from '../study/access.ts';
import { parseAnswerBody, taskOf, verdictViewOf, type StudyDeps } from '../study/service.ts';
import { ownedSession, storeAnswer } from './answer.ts';
import { buildPools, confirmationItem } from './pools.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import type {
	DiagnoseCourse,
	DiagnosePage,
	ProbeSaved,
	ResultSkill,
	ReviewEntry
} from '#lib/diagnose/types.ts';

export interface DiagnoseDeps extends StudyDeps {
	/** The `requires` edges of the course; the approved ones in the database by default. */
	edges?: (courseId: string) => Promise<RequiresEdge[]>;
}

type User = { id: string; locale?: string } | null;

const language = (course: { locale: string }): ContentLanguage =>
	course.locale === 'de' ? 'de' : 'en';

const planOf = (session: StudySession) => session.plan as unknown as DiagnosisPlan;

/** A misconception named by the chosen option of a wrong, confident probe answer. */
interface NamedMisconception {
	attempt_id: string;
	skill_id: string;
	misconception_id: string;
}

/**
 * A validation probe: a skill the diagnosis settled without asking, asked after it settled.
 * `outcome` is filled in when the diagnosis ends; the attempt (`validation`) stays the source.
 */
interface ValidationEntry {
	skill_id: string;
	item_id: string;
	kind: ValidationKind;
	outcome?: Attempt['outcome'];
}

/** What a diagnosis session keeps in its plan: what it asked and why it ended. */
interface DiagnosisPlan {
	schema_version: 1;
	itemIds?: string[];
	skipped?: boolean;
	stop?: StopReason | 'learner';
	misconceptions?: NamedMisconception[];
	/** Planned when the diagnosis settles; absent before, and under a policy without them. */
	validation?: ValidationEntry[];
	/** The learner went through the answered probes with their solutions (`review_at_end`). */
	reviewed?: boolean;
}

/** Everything about a course that the diagnosis reads, in one place. */
interface Context {
	course: DiagnoseCourse;
	graph: SkillGraph;
	skills: Map<string, Skill>;
	edges: RequiresEdge[];
	uses: ItemUse[];
	itemSkill: Map<string, string>;
	probes: Map<string, string[]>;
	weights: Map<string, number>;
	options: DiagnosisOptions;
	/** The course's policy, which decides which probe verdicts count (as in the status fold). */
	policy: PolicyParams;
	/** Skills without a deterministic checker, whose `ai+self` verdicts count. */
	selfAssessed: Set<string>;
	examDate: string | null;
}

async function loadContext(deps: DiagnoseDeps, user: { id: string }, courseId: string) {
	const { db } = deps;
	const { membership } = await memberMayDo(db, user, courseId, 'study');
	const course = membership.course;
	const skills = (await listSkills(db, course.id, { status: 'approved' })).filter(
		(skill) => skill.status === 'approved'
	);
	const edges = await (deps.edges ?? ((id: string) => listApprovedRequires(db, id)))(course.id);
	const graph = makeGraph(
		skills.map((skill) => skill.id),
		edges
	);
	const uses = await listItemUses(db, course.id);
	const seen = await listAttemptedItemIds(db, user.id, course.id);
	const pools = buildPools(uses, seen);
	const policy = await loadPolicyParams(db, course.policyVersion);
	const options: DiagnosisOptions = diagnosisOptionsOf(policy);
	const snapshot = await loadCourseSnapshot(db, course.id);
	const context: Context = {
		course: { id: course.id, title: course.title, locale: course.locale },
		graph,
		skills: new Map(skills.map((skill) => [skill.id, skill])),
		edges,
		uses,
		itemSkill: new Map(uses.map((use) => [use.itemId, use.skillId])),
		probes: pools.probes,
		weights: new Map(skills.map((skill) => [skill.id, skill.examWeight])),
		options,
		policy,
		selfAssessed: new Set(
			snapshot.skills.filter((skill) => skill.selfAssessed).map((skill) => skill.id)
		),
		examDate: membership.examDate
	};
	return context;
}

/**
 * The answers of a diagnosis session, in order, as the pure logic reads them. A verdict the status
 * fold would not count as a probe (status rules 2: an AI verdict) is inconclusive here too, so the
 * diagnosis never concludes more than the skill status does.
 */
function answersOf(context: Context, attempts: readonly Attempt[]): ProbeAnswer[] {
	return attempts.flatMap((attempt) => {
		const skillId = context.itemSkill.get(attempt.itemId);
		if (skillId === undefined) return [];
		const skipped = (attempt.answer as { skipped?: unknown }).skipped === true;
		return [
			probeAnswerOf(
				{
					outcome: attempt.outcome,
					outcomeSource: attempt.outcomeSource,
					confidence: attempt.confidence,
					skipped
				},
				skillId,
				context.policy,
				context.selfAssessed.has(skillId)
			)
		];
	});
}

/** The most probes the diagnosis can ask: a skill is asked at most `wrongToBlock` times. */
const maxProbes = (context: Context): number =>
	Math.min(
		context.options.maxProbes,
		[...context.probes.values()].reduce(
			(sum, items) => sum + Math.min(items.length, context.options.wrongToBlock),
			0
		)
	);

/** The probe item of a skill the session has not asked yet, best first. */
const probeItemOf = (context: Context, skillId: string, asked: ReadonlySet<string>) =>
	context.probes.get(skillId)?.find((itemId) => !asked.has(itemId));

/** The next probe of the session: the skill the logic chooses and an item of it not yet asked. */
function nextProbe(context: Context, attempts: readonly Attempt[]) {
	const answers = answersOf(context, attempts);
	const asked = new Set(attempts.map((attempt) => attempt.itemId));
	const state = replayDiagnosis(context.graph, answers, context.options);
	const input = {
		state,
		graph: context.graph,
		available: new Set(
			[...context.probes.keys()].filter(
				(skillId) => probeItemOf(context, skillId, asked) !== undefined
			)
		),
		weights: context.weights,
		answers,
		options: context.options
	};
	const stop = stopReason(input, context.options);
	const choice = stop === null ? selectProbe(input) : null;
	const itemId = choice === null ? undefined : probeItemOf(context, choice.skillId, asked);
	return { state, stop, choice, itemId };
}

function resultSkill(context: Context, id: string, extra: Partial<ResultSkill> = {}): ResultSkill {
	return {
		id,
		name: context.skills.get(id)?.name ?? id,
		fragile: false,
		inferred: false,
		misconception: false,
		misconceptionNames: [],
		uncertain: false,
		...extra
	};
}

/**
 * The misconceptions of the wrong, confident answers whose chosen option names one. "I don't
 * know", a pending or undecided answer and an unsure one name nothing.
 */
async function namedMisconceptions(
	db: DiagnoseDeps['db'],
	context: Context,
	attempts: readonly Attempt[]
): Promise<NamedMisconception[]> {
	const named: NamedMisconception[] = [];
	for (const attempt of attempts) {
		const skillId = context.itemSkill.get(attempt.itemId);
		const stored = attempt.answer as { skipped?: unknown; value?: unknown };
		if (skillId === undefined || stored.skipped === true) continue;
		if (attempt.outcome !== 'incorrect' && attempt.outcome !== 'partial') continue;
		if (attempt.confidence === null || attempt.confidence < context.options.highConfidence)
			continue;
		const item = await findServerItem(db, attempt.itemId);
		for (const id of chosenMisconceptions(item?.choices ?? null, stored.value)) {
			named.push({ attempt_id: attempt.id, skill_id: skillId, misconception_id: id });
		}
	}
	return named;
}

/** The answers that make the diagnosis: everything but its validation probes. */
const mainAttempts = (attempts: readonly Attempt[]) =>
	attempts.filter((attempt) => !attempt.validation);

/** What the session asks for now. */
type Step =
	| { kind: 'probe'; itemId: string; validation: boolean; max: number }
	| { kind: 'waiting'; attemptId: string; max: number }
	| { kind: 'finish'; stop: StopReason };

/**
 * The step of an open diagnosis. While it is not settled: the next probe, or a wait for an
 * answer that is being checked. Once it is settled, the validation probes of the policy are
 * drawn (seeded by the session, so asking twice gives the same) and written to the plan; they
 * are asked one after the other, and then the diagnosis ends.
 */
async function stepOf(
	db: DiagnoseDeps['db'],
	context: Context,
	session: StudySession,
	attempts: readonly Attempt[]
): Promise<Step> {
	const main = mainAttempts(attempts);
	const pending = attempts.find((attempt) => attempt.outcome === 'pending');
	let plan = planOf(session);
	if (plan.validation === undefined) {
		const { stop, itemId, state } = nextProbe(context, main);
		if (stop === null && itemId !== undefined) {
			return { kind: 'probe', itemId, validation: false, max: maxProbes(context) };
		}
		if (pending) return { kind: 'waiting', attemptId: pending.id, max: maxProbes(context) };
		const asked = new Set(attempts.map((attempt) => attempt.itemId));
		const available = new Set(
			[...context.probes.keys()].filter((id) => probeItemOf(context, id, asked) !== undefined)
		);
		const targets = chooseValidationProbes(
			context.graph,
			state,
			available,
			context.options.validationProbes,
			seedOfText(session.id)
		);
		if (targets.length === 0) return { kind: 'finish', stop: stop ?? 'settled' };
		plan = {
			...plan,
			stop: stop ?? 'settled',
			validation: targets.map((target) => ({
				skill_id: target.skillId,
				item_id: probeItemOf(context, target.skillId, asked)!,
				kind: target.kind
			}))
		};
		await setSessionPlan(db, session.id, plan as never);
	}
	const validation = plan.validation ?? [];
	const max = main.length + validation.length;
	const answered = new Set(attempts.map((attempt) => attempt.itemId));
	const next = validation.find((entry) => !answered.has(entry.item_id));
	if (next) return { kind: 'probe', itemId: next.item_id, validation: true, max };
	if (pending) return { kind: 'waiting', attemptId: pending.id, max };
	return { kind: 'finish', stop: plan.stop === 'limit' ? 'limit' : 'settled' };
}

/** Ends the session with its result and brings the stored skill states up to date. */
async function finish(
	deps: DiagnoseDeps,
	user: { id: string },
	context: Context,
	session: StudySession,
	attempts: readonly Attempt[],
	stop: StopReason | 'learner'
): Promise<void> {
	const { db } = deps;
	if (attempts.length === 0) {
		// Nothing was answered: that is skipping, and it earns nothing.
		await setSessionPlan(db, session.id, { schema_version: 1, skipped: true });
		await endStudySession(db, session.id, { finished: false });
		return;
	}
	const outcomeOf = new Map(
		attempts.filter((attempt) => attempt.validation).map((a) => [a.itemId, a.outcome])
	);
	const current = (await findStudySession(db, session.id)) ?? session;
	const plan: DiagnosisPlan = {
		schema_version: 1,
		itemIds: attempts.map((attempt) => attempt.itemId),
		stop,
		misconceptions: await namedMisconceptions(db, context, mainAttempts(attempts)),
		// A validation probe that was not answered (the learner stopped) is left out.
		validation: (planOf(current).validation ?? []).flatMap((entry) => {
			const outcome = outcomeOf.get(entry.item_id);
			return outcome === undefined ? [] : [{ ...entry, outcome }];
		})
	};
	await setSessionPlan(db, session.id, plan as never);
	await endStudySession(db, session.id, { finished: true });
	await rebuildSkillStates(db, {
		userId: user.id,
		courseId: context.course.id,
		settings: { edges: context.edges, examDate: context.examDate }
	});
	// The placement earns its XP once, the first time it is finished.
	await countSessionInGame(
		db,
		session.id,
		attempts.map((attempt) => attempt.id)
	);
}

/** The page of the diagnosis: start, the probe in front of the person, a wait, or the result. */
export async function loadDiagnosePage(
	deps: DiagnoseDeps,
	user: User,
	courseId: string
): Promise<DiagnosePage> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	if (context.probes.size === 0) return { state: 'empty', course: context.course };

	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose');
	if (!latest) {
		return {
			state: 'start',
			course: context.course,
			skills: context.graph.skills.length,
			max: maxProbes(context),
			skipped: false
		};
	}
	const plan = planOf(latest);
	if (latest.endedAt !== null && plan.skipped === true) {
		return {
			state: 'start',
			course: context.course,
			skills: context.graph.skills.length,
			max: maxProbes(context),
			skipped: true
		};
	}

	const attempts = await listSessionAttempts(db, latest.id);
	if (latest.endedAt !== null) return endPage(deps, user!, context, latest, attempts);

	const step = await stepOf(db, context, latest, attempts);
	if (step.kind === 'waiting') {
		return {
			state: 'waiting',
			course: context.course,
			sessionId: latest.id,
			answered: attempts.length,
			max: step.max,
			attemptId: step.attemptId
		};
	}
	if (step.kind === 'finish') {
		await finish(deps, user!, context, latest, attempts, step.stop);
		const ended = (await findStudySession(db, latest.id)) ?? latest;
		return endPage(deps, user!, context, ended, attempts);
	}
	const item = await findServerItem(db, step.itemId);
	if (!item) error(404, 'Not found');
	return {
		state: 'probe',
		course: context.course,
		sessionId: latest.id,
		answered: attempts.length,
		max: Math.max(step.max, attempts.length + 1),
		current: taskOf(item, attempts.length + 1, language(context.course), null)
	};
}

/**
 * What an ended diagnosis shows: under `review_at_end`, first every answered probe with the
 * learner's answer and the reference solution, until the learner moves on; then the result.
 */
async function endPage(
	deps: DiagnoseDeps,
	user: { id: string },
	context: Context,
	session: StudySession,
	attempts: readonly Attempt[]
): Promise<DiagnosePage> {
	if (!context.options.reviewAtEnd || planOf(session).reviewed === true) {
		return resultPage(deps, user, context, session, attempts);
	}
	const lang = language(context.course);
	const entries: ReviewEntry[] = [];
	for (const [index, attempt] of attempts.entries()) {
		const item = await findServerItem(deps.db, attempt.itemId);
		if (!item) continue;
		const verdict = await verdictViewOf(deps.db, attempt, item, lang);
		const skillId = context.itemSkill.get(attempt.itemId);
		entries.push({
			attemptId: attempt.id,
			position: index + 1,
			skill: context.skills.get(skillId ?? '')?.name ?? '',
			// Gaps are written into the prompt as [[id]]; here they are blanks.
			promptHtml: renderMarkdown(item.promptMd.replace(/\[\[[^\]]*\]\]/g, '\\_\\_\\_'), lang),
			skipped: verdict.skipped,
			display: verdict.display,
			outcome: attempt.outcome === 'pending' ? null : verdict.outcome,
			referenceHtml: verdict.referenceHtml
		});
	}
	return { state: 'review', course: context.course, entries };
}

async function resultPage(
	deps: DiagnoseDeps,
	user: { id: string },
	context: Context,
	session: StudySession,
	attempts: readonly Attempt[]
): Promise<DiagnosePage> {
	const answers = answersOf(context, mainAttempts(attempts));
	const named = planOf(session).misconceptions ?? [];
	const labels = await listMisconceptionLabels(
		deps.db,
		named.map((entry) => entry.misconception_id)
	);
	const namesOf = (skillId: string) => [
		...new Set(
			named
				.filter((entry) => entry.skill_id === skillId)
				.flatMap((entry) => labels.get(entry.misconception_id) ?? [])
		)
	];
	const state = replayDiagnosis(context.graph, answers, context.options);
	const summary = summariseDiagnosis(context.graph, state);
	const fragile = new Set(summary.fragile);
	const inferred = new Set(summary.inferred);
	const misconceptions = new Set(summary.misconceptions);
	const uncertain = new Set(summary.uncertain);
	const targets = await confirmationTargets(deps, user, context, attempts, summary.known, fragile);
	return {
		state: 'result',
		course: context.course,
		probes: state.asked.length,
		known: summary.known.map((id) =>
			resultSkill(context, id, { fragile: fragile.has(id), inferred: inferred.has(id) })
		),
		notKnown: summary.notKnown.map((id) =>
			resultSkill(context, id, {
				misconception: misconceptions.has(id) || namesOf(id).length > 0,
				misconceptionNames: namesOf(id),
				uncertain: uncertain.has(id)
			})
		),
		untested: summary.untested.map((id) => resultSkill(context, id)),
		confirmable: targets.length
	};
}

/** Starts the diagnosis, or returns to the one that is open. */
export async function startDiagnosis(
	deps: DiagnoseDeps,
	user: User,
	courseId: string
): Promise<StudySession> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	if (context.probes.size === 0) error(409, 'The course has no tasks that can serve as probes');
	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose');
	if (latest && latest.endedAt === null) return latest;
	if (latest && planOf(latest).skipped !== true) error(409, 'The diagnosis is done');
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'diagnose',
		plan: { schema_version: 1, itemIds: [] }
	});
}

/** Skips the diagnosis: every skill stays unseen, nothing is earned. */
export async function skipDiagnosis(deps: DiagnoseDeps, user: User, courseId: string) {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose');
	if (latest && (latest.endedAt === null || planOf(latest).skipped !== true)) {
		if (latest.endedAt === null) {
			const attempts = await listSessionAttempts(db, latest.id);
			if (attempts.length > 0) error(409, 'The diagnosis has begun');
			await setSessionPlan(db, latest.id, { schema_version: 1, skipped: true });
			await endStudySession(db, latest.id, { finished: false });
			return;
		}
		error(409, 'The diagnosis is done');
	}
	if (latest) return;
	const session = await startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'diagnose',
		plan: { schema_version: 1, skipped: true }
	});
	await endStudySession(db, session.id, { finished: false });
}

/** The person has gone through the answered probes: the result comes next. */
export async function finishReview(deps: DiagnoseDeps, user: User, courseId: string) {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose');
	if (!latest || latest.endedAt === null || planOf(latest).skipped === true) {
		error(409, 'There is no diagnosis to review');
	}
	const plan: DiagnosisPlan = { ...planOf(latest), reviewed: true };
	await setSessionPlan(db, latest.id, plan as never);
}

/** The person stops: what was answered is the result; untested skills stay untested. */
export async function stopDiagnosis(deps: DiagnoseDeps, user: User, courseId: string) {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose', {
		open: true
	});
	if (!latest) error(409, 'No diagnosis is open');
	const context = await loadContext(deps, user!, course.id);
	const attempts = await listSessionAttempts(db, latest.id);
	// A stop among the validation probes keeps the reason the diagnosis itself ended for.
	const planned = planOf(latest);
	const stop = planned.validation !== undefined && planned.stop ? planned.stop : 'learner';
	await finish(deps, user!, context, latest, attempts, stop);
}

/**
 * The answer to a probe. Only the probe that is in front of the person can be answered, and the
 * answer says nothing about the verdict: the diagnosis shows none.
 */
export async function submitProbe(
	deps: DiagnoseDeps,
	user: User,
	courseId: string,
	rawBody: unknown
): Promise<ProbeSaved> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const body = parseAnswerBody(rawBody);
	const session = await ownedSession(db, user!, course, body.sessionId);
	if (session.mode !== 'diagnose' || session.endedAt !== null) error(409, 'The diagnosis is over');
	const context = await loadContext(deps, user!, course.id);
	const existing = await findSessionItemAttempt(db, session.id, body.itemId);
	let validation = false;
	if (!existing) {
		const attempts = await listSessionAttempts(db, session.id);
		const step = await stepOf(db, context, session, attempts);
		if (step.kind !== 'probe' || step.itemId !== body.itemId) error(404, 'Not found');
		validation = step.validation;
	}
	const item = await findServerItem(db, body.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	await storeAnswer(deps, user!, course, session, item, body, 'diagnose', existing, {
		validation
	});
	return { saved: true };
}

/**
 * The skills whose provisional status a confirmation check can settle: known in the diagnosis,
 * not yet past it in the stored state, and with a check task other than the probes of the
 * diagnosis (`attempts`). In the order of the checks.
 */
async function confirmationTargets(
	deps: DiagnoseDeps,
	user: { id: string },
	context: Context,
	attempts: readonly Attempt[],
	known: readonly string[],
	fragile: ReadonlySet<string>
): Promise<{ skillId: string; itemId: string }[]> {
	const states = await listSkillStates(deps.db, user.id, context.course.id);
	const past = new Set(
		states
			.filter((row) => ['learning', 'consolidating', 'mastered'].includes(row.status))
			.map((row) => row.skillId)
	);
	const seen = await listAttemptedItemIds(deps.db, user.id, context.course.id);
	const probed = new Set(attempts.map((attempt) => attempt.itemId));
	const order = confirmationOrder(
		context.graph,
		known.filter((id) => !past.has(id)),
		context.weights,
		fragile
	);
	const targets: { skillId: string; itemId: string }[] = [];
	for (const skillId of order) {
		const itemId = confirmationItem(context.uses, skillId, seen, probed);
		if (itemId !== undefined) targets.push({ skillId, itemId });
	}
	return targets;
}

/**
 * Starts the confirmation check: an ordinary check session with one task for each provisional
 * skill. Only a correct answer in it moves a skill on; the check path decides, not this module.
 */
export async function startConfirmation(
	deps: DiagnoseDeps,
	user: User,
	courseId: string
): Promise<StudySession> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	const latest = await findLatestSessionOfMode(db, user!.id, course.id, 'diagnose');
	if (!latest || latest.endedAt === null || planOf(latest).skipped === true) {
		error(409, 'There is no diagnosis to confirm');
	}
	const attempts = await listSessionAttempts(db, latest.id);
	const answers = answersOf(context, mainAttempts(attempts));
	const summary = summariseDiagnosis(
		context.graph,
		replayDiagnosis(context.graph, answers, context.options)
	);
	const targets = await confirmationTargets(
		deps,
		user!,
		context,
		attempts,
		summary.known,
		new Set(summary.fragile)
	);
	if (targets.length === 0) error(409, 'Nothing is left to confirm');
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'check',
		plan: { schema_version: 1, itemIds: targets.map((target) => target.itemId) }
	});
}

export { MAX_PROBES };
