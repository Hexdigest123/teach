import { listRecompilable, recordRecompile, type Db } from '@teach/db';
import { LeanRefusedError, type LeanClient } from '@teach/lean';

export interface RecompileReport {
	checked: number;
	compiled: number;
	/** Statements that no longer compile with the new toolchain or Mathlib; they are unavailable now. */
	broken: { id: string; templateId: string; was: string; reason: string }[];
	toolchain: string | null;
	mathlibRev: string | null;
}

/**
 * The step of the upgrade procedure of Lean and Mathlib that touches data (docs/13): compile
 * every statement with its reference proof against the service that runs the NEW pins. A
 * statement that compiles is stored with the new versions. One that does not becomes
 * unavailable and loses its approval, so that Lean verdicts never rest on a statement that
 * nobody has seen compile. The golden set is rerun afterwards: this does not decide the gate.
 */
export async function recompileStatements(db: Db, lean: LeanClient): Promise<RecompileReport> {
	const engine = await lean.version();
	const statements = await listRecompilable(db);
	const report: RecompileReport = {
		checked: statements.length,
		compiled: 0,
		broken: [],
		toolchain: engine.lean,
		mathlibRev: engine.mathlib
	};
	if (engine.kernel !== 'lean')
		throw new Error('The recompilation needs the real kernel, not the fake one');
	for (const statement of statements) {
		let reason: string;
		let accepted: boolean;
		try {
			const result = await lean.prove(
				{ imports: statement.imports, opens: statement.opens, source: statement.leanSource },
				statement.referenceProof
			);
			accepted = result.accepted;
			reason = result.reason;
		} catch (error) {
			if (!(error instanceof LeanRefusedError)) throw error;
			accepted = false;
			reason = `refused_${error.code}`;
		}
		if (accepted) {
			await recordRecompile(db, statement.id, {
				ok: true,
				toolchain: engine.lean,
				mathlibRev: engine.mathlib
			});
			report.compiled += 1;
		} else {
			await recordRecompile(db, statement.id, { ok: false });
			report.broken.push({
				id: statement.id,
				templateId: statement.templateId,
				was: statement.status,
				reason
			});
		}
	}
	return report;
}
