import { z } from 'zod';

// Ids are PostgreSQL integers.
export const fileIdSchema = z.coerce.number().int().positive().max(2_147_483_647);

export const listFilesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** The `nextCursor` from the previous page. */
  after: fileIdSchema.optional(),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;
