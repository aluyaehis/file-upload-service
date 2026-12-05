import { defineConfig } from 'drizzle-kit';

// After changing src/db/schema.ts: `npm run db:generate -- --name=<what changed>`,
// read the generated SQL, and commit it. The app applies pending migrations at startup.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL! },
});
