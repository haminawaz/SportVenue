import { defineConfig } from 'drizzle-kit';

/** Generates SQL from the schema. It never connects to a database; `npm run db:migrate` applies the files. */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
});
