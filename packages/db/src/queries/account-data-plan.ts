/**
 * What happens to every table when a person asks for their data or deletes their account
 * (docs/08: "Export and deletion"; docs/05: "Retention and deletion"). Every table of the
 * database is named here once, and a test reads the live schema and fails when a table is missing
 * or a table with a reference to a person is filed as something that holds no personal data. A
 * new table therefore needs a decision from whoever adds it.
 *
 * Kinds:
 * - `person`: rows that belong to one person, found by `scope` (`$1` is the person's id). They are
 *   exported, and removed with the account by the foreign key (`cascade`) or by a statement in
 *   `deleteAccountData`.
 * - `dependent`: rows that hang on a `person` row and are found through it. Exported, and removed
 *   by the foreign key of their parent.
 * - `reference`: rows of other people or of the system that name the person in a column. The
 *   reference is emptied (`set null`) and the row stays, or the row goes (`delete`).
 * - `course`: the content of a course. It is not the person's data; it goes when a person who owns
 *   the course is deleted, together with the course.
 * - `system`: no relation to a person.
 * - `kept`: kept on purpose, with the reason.
 */

export type AccountDataKind = 'person' | 'dependent' | 'reference' | 'course' | 'system' | 'kept';

export interface AccountTablePlan {
	kind: AccountDataKind;
	/** `person` and `dependent`: a condition on the table, with `$1` for the person's id. */
	scope?: string;
	/** Columns that are left out of the export: secrets, and what the person cannot use. */
	omit?: readonly string[];
	/** Left out of the export altogether, with the reason. */
	notExported?: string;
	/** Columns that refer to a person and are emptied or whose row goes. */
	references?: readonly string[];
	/** What deletion does to the rows that name the person. */
	onDelete?: 'cascade' | 'set null' | 'delete' | 'anonymise';
	/** A column whose rule differs from `onDelete`. */
	columnRules?: Readonly<Record<string, 'cascade' | 'set null'>>;
	/** `kept`: why. */
	reason?: string;
}

const own = (column = 'user_id'): AccountTablePlan => ({
	kind: 'person',
	scope: `${column} = $1`,
	references: [column],
	onDelete: 'cascade'
});

export const accountDataPlan = {
	user: {
		kind: 'person',
		scope: 'id = $1',
		references: ['id'],
		onDelete: 'cascade'
	},
	account: {
		...own(),
		omit: ['access_token', 'refresh_token', 'id_token', 'password']
	},
	// Better Auth keeps the live sessions in Redis; this table holds their record. The token is a
	// credential and does not leave the server.
	session: { ...own(), omit: ['token'] },
	passkey: { ...own(), omit: ['public_key'] },
	account_export: own(),
	attempt: own(),
	item_exposure: own(),
	attempt_asset: own(),
	study_session: own(),
	review_log: own(),
	skill_state: own(),
	path_pass: own(),
	xp_event: own(),
	game_state: own(),
	badge_award: own(),
	enrollment: own(),
	course_member: own(),
	mock_sitting: own(),
	item_flag: {
		...own(),
		references: ['user_id', 'resolved_by'],
		// A flag the person resolved for somebody else stays, without the name of the editor.
		columnRules: { resolved_by: 'set null' }
	},
	template_bulk_review: own(),
	notification_settings: own(),
	board_membership: own(),
	reminder_log: own(),
	verdict: {
		kind: 'dependent',
		scope: 'attempt_id in (select id from attempt where user_id = $1)',
		onDelete: 'cascade'
	},
	feedback: {
		kind: 'dependent',
		scope: 'attempt_id in (select id from attempt where user_id = $1)',
		onDelete: 'cascade'
	},
	proof_assessment: {
		kind: 'dependent',
		scope: 'attempt_id in (select id from attempt where user_id = $1)',
		onDelete: 'cascade'
	},
	mock_sitting_answer: {
		kind: 'dependent',
		scope: 'sitting_id in (select id from mock_sitting where user_id = $1)',
		onDelete: 'cascade'
	},
	audit_log: {
		kind: 'reference',
		scope: 'actor_id = $1',
		omit: ['ip_hash'],
		references: ['actor_id'],
		onDelete: 'anonymise'
	},
	llm_call: {
		kind: 'reference',
		scope: 'user_id = $1',
		references: ['user_id'],
		onDelete: 'set null'
	},
	job_run: {
		kind: 'reference',
		scope: 'user_id = $1',
		omit: ['input'],
		references: ['user_id'],
		onDelete: 'delete'
	},
	invitation: {
		kind: 'reference',
		scope: 'email = (select email from "user" where id = $1)',
		notExported: 'the invitation that created the account; the address is in the profile',
		references: ['invited_by'],
		onDelete: 'set null'
	},
	course_invitation: {
		kind: 'reference',
		scope: 'email = (select email from "user" where id = $1)',
		notExported: 'offers to the address of the person; the course owner holds the other side',
		references: ['invited_by'],
		onDelete: 'set null'
	},
	verification: {
		kind: 'reference',
		notExported: 'pending sign-in codes and challenges; they hold credentials',
		onDelete: 'delete'
	},
	source_document: {
		kind: 'reference',
		scope: 'uploaded_by = $1',
		references: ['uploaded_by'],
		onDelete: 'set null'
	},
	mock_exam: {
		kind: 'reference',
		scope: 'created_by = $1',
		notExported: 'course content; only the link to the author is removed',
		references: ['created_by'],
		onDelete: 'set null'
	},
	formal_statement: {
		kind: 'reference',
		notExported: 'course content; only the link to the person who approved it is removed',
		references: ['approved_by'],
		onDelete: 'set null'
	},
	lean_golden_run: {
		kind: 'reference',
		notExported: 'course content; only the link to the person who made it is removed',
		references: ['created_by'],
		onDelete: 'set null'
	},
	course: {
		kind: 'course',
		scope: 'owner_id = $1',
		references: ['owner_id'],
		onDelete: 'delete'
	},
	document_draft: { kind: 'course' },
	item: { kind: 'course' },
	item_skill: { kind: 'course' },
	item_template: { kind: 'course' },
	misconception: { kind: 'course' },
	mock_exam_part: { kind: 'course' },
	skill: { kind: 'course' },
	skill_edge: { kind: 'course' },
	source_chunk: { kind: 'course' },
	source_page: { kind: 'course' },
	source_task: { kind: 'course' },
	source_task_skill: { kind: 'course' },
	template_skill: { kind: 'course' },
	unit: { kind: 'course' },
	unit_skill: { kind: 'course' },
	budget: { kind: 'system' },
	lease: { kind: 'system' },
	// Requests of background model calls over course material, with no reference to a person;
	// removed after some days by the daily retention job.
	llm_request: { kind: 'system' },
	model_slot: { kind: 'system' },
	policy: { kind: 'system' }
} as const satisfies Record<string, AccountTablePlan>;

export type AccountTableName = keyof typeof accountDataPlan;

/**
 * Tables that hold the person's identifier after the account is gone, on purpose. None: the audit
 * log loses the reference by anonymisation (`audit_log_refuse_update`, migration 0019). The
 * integration test of the package looks for the identifier in every column of every table and
 * allows exactly this list.
 */
export const keptAfterDeletion: readonly AccountTableName[] = [];

/** The tables a person's export holds, in the order of the archive. */
export const exportedTables = (
	Object.entries(accountDataPlan) as [AccountTableName, AccountTablePlan][]
)
	.filter(
		([, plan]) =>
			plan.kind !== 'system' &&
			plan.kind !== 'kept' &&
			plan.scope !== undefined &&
			plan.notExported === undefined
	)
	.map(([name]) => name);

/**
 * Tables of packages that are not merged into every checkout yet. They are in the plan so that
 * the work of that package is covered the day it arrives; the export skips a table the database
 * does not have, and the test of the plan allows these to be missing.
 */
export const tablesAwaitingMerge: readonly AccountTableName[] = [];
