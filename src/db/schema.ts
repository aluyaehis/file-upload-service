import { bigint, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull().unique(), // the database enforces it: a duplicate sign-up is a 409
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const files = pgTable(
  'files',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Where the object lives in the bucket. Never derived from the client's file name. */
    storageKey: text('storage_key').notNull().unique(),
    /** The client's file name, for display and downloads only. */
    name: text().notNull(),
    /** Detected from the file's bytes, not the client's claim. */
    contentType: text('content_type').notNull(),
    // Bytes. 'number' mode is exact below 2^53 (8 PiB), far above any upload limit.
    size: bigint({ mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('files_owner_id_id_idx').on(t.ownerId, t.id)], // "this user's files, by id"
);

export type UserRow = typeof users.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type NewFileRow = typeof files.$inferInsert;
