import { z } from 'zod';

/**
 * Each section reads and validates only the variables it needs, so a missing value stops
 * the app at startup with a message naming it, and tests only set what they use.
 */
function parse<T extends z.ZodType>(section: string, schema: T): z.infer<T> {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid ${section} configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const databaseConfig = () =>
  parse('database', z.object({ DATABASE_URL: z.string().min(1) }));

export const authConfig = () =>
  parse(
    'authentication',
    z.object({
      // HS256 needs a key of at least 32 bytes; @nestjs/authentication refuses shorter ones.
      JWT_SECRET: z.string().refine((s) => Buffer.byteLength(s) >= 32, {
        message: 'JWT_SECRET must be at least 32 bytes',
      }),
    }),
  );

export const storageConfig = () =>
  parse(
    'storage',
    z.object({
      S3_BUCKET: z.string().min(1),
      S3_REGION: z.string().min(1).default('us-east-1'),
      S3_ENDPOINT: z.url().optional(),
      S3_FORCE_PATH_STYLE: z.stringbool().default(false),
      // Credentials come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, read by S3Disk itself.
    }),
  );
