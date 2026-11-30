import {
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	type Db,
	type Executor
} from '@teach/db';
import { generateStructuredTasks, type ReferenceProof } from './structured';
import { parseRubric, type Criterion } from './rubric';

export interface ProofTaskInput {
	courseId: string;
	skillId: string;
	/** The task text of the free-text proof. */
	statementMd: string;
	/** The reference proof the learner sees after answering. */
	referenceSolutionMd: string;
	criteria: Criterion[];
	passPoints?: number;
	/** The same proof as steps: the structured tasks are made from it. */
	reference?: ReferenceProof;
	/** A short stable name, so that two proofs in one course keep their variant keys apart. */
	key: string;
}

export interface CreatedProofTasks {
	/** The free-text proof item. */
	proofItemId: string;
	/** The ordering, gaps and find-the-error items made from the reference proof. */
	structuredItemIds: string[];
}

/**
 * Creates the tasks of one proof: the free-text item, judged by a rubric (checker primitive
 * `rubric`, which is what makes a skill self-assessed), and the structured items generated from
 * the reference proof (PRF-1), which are ordinary ordering, gaps and choice items.
 */
export async function createProofTasks(
	db: Executor,
	input: ProofTaskInput
): Promise<CreatedProofTasks> {
	const spec = {
		schema_version: 1 as const,
		primitive: 'rubric' as const,
		criteria: input.criteria,
		...(input.passPoints === undefined ? {} : { pass_points: input.passPoints })
	};
	if (!parseRubric(spec)) throw new Error('The rubric of the proof is not valid');
	const skills = [{ skillId: input.skillId, role: 'primary' as const }];

	return db.transaction(async (tx) => {
		const make = async (task: {
			variantKey: string;
			answerType: 'proof' | 'ordering' | 'gaps' | 'choice';
			promptMd: string;
			checkerSpec: Record<string, unknown> & { schema_version: number };
			choices?: Record<string, unknown> & { schema_version: number };
			referenceSolutionMd: string;
			expectedSeconds: number;
		}) => {
			const template = await createItemTemplate(tx, {
				courseId: input.courseId,
				answerType: task.answerType,
				purpose: 'check',
				promptTemplateMd: task.promptMd,
				checkerSpec: task.checkerSpec,
				expectedSeconds: task.expectedSeconds,
				status: 'approved',
				createdBy: 'user',
				skills
			});
			const item = await createItem(tx, {
				templateId: template.id,
				variantKey: task.variantKey,
				promptMd: task.promptMd,
				checkerSpec: task.checkerSpec,
				referenceSolutionMd: task.referenceSolutionMd,
				choices: task.choices ?? null,
				source: 'manual',
				status: 'active',
				skills
			});
			return item.id;
		};

		const proofItemId = await make({
			variantKey: `${input.key}-proof`,
			answerType: 'proof',
			promptMd: input.statementMd,
			checkerSpec: spec,
			referenceSolutionMd: input.referenceSolutionMd,
			expectedSeconds: 600
		});
		const structuredItemIds: string[] = [];
		if (input.reference) {
			let number = 0;
			for (const task of generateStructuredTasks(input.reference)) {
				number += 1;
				structuredItemIds.push(
					await make({
						variantKey: `${input.key}-${task.kind}-${number}`,
						answerType: task.answerType,
						promptMd: task.promptMd,
						checkerSpec: task.checkerSpec,
						choices: task.choices,
						referenceSolutionMd: task.referenceSolutionMd,
						expectedSeconds: task.expectedSeconds
					})
				);
			}
		}
		return { proofItemId, structuredItemIds };
	});
}

const demoSteps = [
	{
		text: 'Let $a = 2k$ and $b = 2m$ with whole numbers $k$ and $m$.',
		gaps: ['b = 2m'],
		flawed: 'Let $a = 2k$ and $b = 2k + 1$ with whole numbers $k$ and $m$.'
	},
	{ text: 'Then $a + b = 2k + 2m$.' },
	{ text: 'So $a + b = 2(k + m)$, which is even.', gaps: ['2(k + m)'] }
];

export const demoCourseTitle = 'Proofs for beginners';

/** A small course with one proof skill, for trying the proof screen: `teach seed m8-proofs`. */
export async function seedProofCourse(db: Db, ownerId: string) {
	const course = await createCourseWithOwner(db, {
		ownerId,
		title: demoCourseTitle,
		locale: 'en'
	});
	const skill = await createSkill(db, {
		courseId: course.id,
		slug: 'even-sums',
		name: 'Proving statements about even numbers',
		kind: 'proof',
		status: 'approved'
	});
	const reference: ReferenceProof = {
		statement: 'The sum of two even numbers is even.',
		steps: demoSteps
	};
	const created = await createProofTasks(db, {
		courseId: course.id,
		skillId: skill.id,
		key: 'even-sum',
		statementMd: 'Prove that the sum of two even numbers is even.',
		referenceSolutionMd: reference.steps.map((step, i) => `${i + 1}. ${step.text}`).join('\n'),
		criteria: [
			{ id: 'setup', text: 'Writes both numbers as twice a whole number.', points: 1 },
			{ id: 'sum', text: 'Adds them and collects the common factor 2.', points: 2 },
			{ id: 'conclude', text: 'Concludes that the sum is even.', points: 1 }
		],
		passPoints: 3,
		reference
	});
	return { course, ...created };
}
