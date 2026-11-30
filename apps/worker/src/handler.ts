import type { Db, JobRun, Tx } from '@teach/db';
import type { AnyJobDefinition, InputOf } from '@teach/jobs';

export interface JobContext<Input> {
	readonly run: JobRun;
	readonly input: Input;
	/** 1 for the first attempt of the row; a job that started again after a crash counts up as well. */
	readonly attempt: number;
	readonly db: Db;
	/** Tells whoever listens to the channels of the job how far it is. */
	progress(done: number, total: number): Promise<void>;
	/**
	 * Ends the job as succeeded and runs `effect`, in one transaction. The effect runs only for
	 * the call that made the change: when the job has succeeded already, because an earlier run
	 * got that far before it died, it returns false and the effect does not run again. Work that
	 * has to happen exactly once belongs in `effect`; everything before the commit may run
	 * again after a crash and must be safe to repeat. A handler that returns without calling
	 * it is committed without an effect.
	 */
	commit(effect?: (tx: Tx) => Promise<void>): Promise<boolean>;
}

export type JobHandler<Input> = (context: JobContext<Input>) => Promise<void>;

/** One handler for every kind of a set of definitions; leaving one out is a type error. */
export type JobHandlers<Definitions extends Record<string, AnyJobDefinition>> = {
	[Kind in keyof Definitions]: JobHandler<InputOf<Definitions[Kind]>>;
};
