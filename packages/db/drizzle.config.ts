import { defineConfig } from 'drizzle-kit';

// Only `generate` is used. Migrations are applied by src/migrate.ts.
export default defineConfig({
	dialect: 'postgresql',
	schema: './src/schema/index.ts',
	out: './migrations'
});
