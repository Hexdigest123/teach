import type { Command } from '../command';
import { status } from './status';
import { usersList } from './users';

/** Every command, in the order that `teach --help` lists them. */
export const commands: readonly Command[] = [status, usersList];
