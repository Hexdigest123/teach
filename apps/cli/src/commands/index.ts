import type { Command } from '../command';
import { adminDemote, adminInvite, adminPromote } from './admin';
import { auditTail } from './audit';
import { backupCreate, backupDrill, backupList, backupPrune, backupRestore } from './backup';
import { dbExport, dbMigrate, dbRestore } from './database';
import { keysGenerate, keysRotate, keysStatus } from './keys';
import { invitationsList, invitationsRevoke } from './invitations';
import { monitor } from './monitor';
import { seedM2 } from './seed';
import { seedProofs } from './seed-proofs';
import { skillsRecompute } from './skills';
import { status } from './status';
import { userSetEmail, userSignOut } from './user';
import { usersList } from './users';

/** Every command, in the order that `teach --help` lists them. */
export const commands: readonly Command[] = [
	status,
	usersList,
	adminInvite,
	adminPromote,
	adminDemote,
	userSetEmail,
	userSignOut,
	invitationsList,
	invitationsRevoke,
	auditTail,
	dbMigrate,
	dbExport,
	dbRestore,
	backupCreate,
	backupList,
	backupPrune,
	backupDrill,
	backupRestore,
	keysStatus,
	keysRotate,
	keysGenerate,
	monitor,
	seedM2,
	seedProofs,
	skillsRecompute
];
