import { getDb } from '../connections.ts';
import type { ProgressDeps } from './progress.ts';

export const progressDeps = (): ProgressDeps => ({ db: getDb() });
