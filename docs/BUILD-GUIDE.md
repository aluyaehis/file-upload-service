# Build guide: file uploads to S3, with users and a database

Type these steps in order. Each one ends at a point where the project still compiles
(`npx tsc --noEmit`), so you can check your work as you go.

What you end up with:

| Route | Who | What it does |
| --- | --- | --- |
| `POST /auth/register` | anyone | create an account (email + password) |
| `POST /auth/token` | anyone | sign in, get an access token |
| `GET /auth/me` | signed in | who am I |
| `POST /files` | signed in | upload a file (multipart, field `file`) |
| `GET /files` | signed in | list **your** files, 20 at a time |
| `GET /files/:id` | signed in | one file's details |
| `GET /files/:id/download` | signed in | download the file |
| `DELETE /files/:id` | signed in | delete it |

How a request flows: **guard** (is there a valid token?) → **interceptor** (stream the upload to
S3, checking type and size) → **pipe** (validate params/body with Zod) → **controller** (HTTP only)
→ **service** (the rules) → **repository** (the SQL).

---

## Step 1: Install packages

```bash
npm i @nestjs/storage @nestjs/drizzle drizzle-orm@rc pg zod @nestjs/authentication
npm i -D drizzle-kit@rc @types/pg @types/multer @electric-sql/pglite
```

- `@nestjs/storage`: Nest's file storage. Talks to S3 (and MinIO) directly, no AWS SDK.
- `@nestjs/drizzle` + `drizzle-orm` + `pg`: the database layer for PostgreSQL.
- `zod`: validates request bodies and settings.
- `@nestjs/authentication`: sign-in, password hashing, tokens, the global guard.
- `drizzle-kit`: generates SQL migrations from your schema.
- `@electric-sql/pglite`: PostgreSQL in memory, used only by the tests.

Add these to the `"scripts"` in `package.json`:

```json
"db:generate": "drizzle-kit generate",
"services:up": "docker compose up -d",
"services:down": "docker compose down"
```

---

## Step 2: Local Postgres and S3 (MinIO) with Docker

**`docker-compose.yml`** (project root)

```yaml
# Local development services: PostgreSQL for file metadata, MinIO as an S3-compatible store.
# Start with `docker compose up -d`; data survives restarts in the named volumes.
services:
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app
      POSTGRES_DB: file_upload
    ports:
      - '5432:5432'
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U app -d file_upload']
      interval: 5s
      timeout: 3s
      retries: 10

  minio:
    image: minio/minio:latest
    command: server /data --console-address ':9001'
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    ports:
      - '9000:9000' # S3 API
      - '9001:9001' # web console: http://localhost:9001
    volumes:
      - minio-data:/data
    healthcheck:
      test: ['CMD', 'mc', 'ready', 'local']
      interval: 5s
      timeout: 3s
      retries: 10

  # Creates the bucket once MinIO is up, then exits.
  minio-init:
    image: minio/mc:latest
    depends_on:
      minio:
        condition: service_healthy
    entrypoint: >
      /bin/sh -c "
      mc alias set local http://minio:9000 minioadmin minioadmin &&
      mc mb --ignore-existing local/uploads
      "

volumes:
  postgres-data:
  minio-data:
```

MinIO speaks the same protocol as AWS S3, so the app code is identical; only the settings
in `.env` change when you move to real S3.

---

## Step 3: Settings

**`.env.example`** (project root, committed to git so others know what to set)

```bash
PORT=3000

# PostgreSQL (docker-compose.yml)
DATABASE_URL=postgres://app:app@localhost:5432/file_upload

# Signs access tokens. At least 32 bytes: generate one with
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
JWT_SECRET=

# S3. These values point at the local MinIO from docker-compose.yml.
# For AWS S3: remove S3_ENDPOINT, set S3_FORCE_PATH_STYLE=false, your region, bucket and keys.
S3_BUCKET=uploads
S3_REGION=us-east-1
S3_ENDPOINT=http://localhost:9000
S3_FORCE_PATH_STYLE=true
AWS_ACCESS_KEY_ID=minioadmin
AWS_SECRET_ACCESS_KEY=minioadmin

# NestJS Observe, written by `npx @nestjs/observe link`
OBSERVE_APP_KEY=
OBSERVE_APP_SECRET=
```

Then add the same values to your real **`.env`** (which git ignores), with a generated
`JWT_SECRET`. Run the `node -e ...` command from the comment to make one.

**`src/config/config.ts`**: reads and checks the settings, so a missing one stops the app
at startup with a clear message instead of failing later.

```ts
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
```

> Why `z.stringbool()` and not `z.coerce.boolean()`? Environment variables are strings, and
> `Boolean("false")` is `true`. `stringbool` understands `"false"`.

---

## Step 4: Database schema and migration

**`src/db/schema.ts`**: the two tables, written in TypeScript.

```ts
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
```

Things to notice:
- The **file itself is not in the database**. Only its details are. The bytes live in S3 under
  `storageKey`.
- The index on `(owner_id, id)` makes "list this user's files in order" fast.
- `withTimezone: true` stores times in UTC.

**`src/db/database.ts`**

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** The injected database (`@InjectDrizzle()`). */
export type Database = NodePgDatabase;

/** Drizzle wraps the driver's error: walk the causes for PostgreSQL's unique_violation. */
export function isUniqueViolation(error: unknown): boolean {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === '23505') return true;
  }
  return false;
}
```

**`drizzle.config.ts`** (project root)

```ts
import { defineConfig } from 'drizzle-kit';

// After changing src/db/schema.ts: `npm run db:generate -- --name=<what changed>`,
// read the generated SQL, and commit it. The app applies pending migrations at startup.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL! },
});
```

Now generate the migration (no database needed for this):

```bash
npm run db:generate -- --name=init
```

Open `drizzle/<timestamp>_init/migration.sql` and read it: it's the `CREATE TABLE` SQL for your
schema. Commit this folder; never edit a migration after it has run somewhere.

---

## Step 5: Authentication

**`src/auth/auth-user.ts`**: the shape of "the signed-in user". It teaches the auth package
your type, so `@CurrentUser()` is typed everywhere.

```ts
/** The signed-in user, as @CurrentUser() and AuthenticationContext give it. Never holds the hash. */
export interface AuthUser {
  id: number;
  email: string;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    refreshTokens: false; // matches `refreshToken: false` in AuthModule: access tokens only
  }
}
```

**`src/auth/users.repository.ts`**: all SQL for users. The password hash never leaves this file
except through `findCredentials`.

```ts
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { isUniqueViolation, type Database } from '../db/database.js';
import { users } from '../db/schema.js';
import type { AuthUser } from './auth-user.js';

const publicColumns = { id: users.id, email: users.email };

/** The password hash stays in here: everything outside gets an AuthUser without it. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(email: string, passwordHash: string): Promise<AuthUser> {
    try {
      const [user] = await this.db
        .insert(users)
        .values({ email, passwordHash })
        .returning(publicColumns);
      return user;
    } catch (error) {
      // Insert, then map the violation: a lookup first would let two sign-ups race.
      if (isUniqueViolation(error)) throw new ConflictException('Email already registered');
      throw error;
    }
  }

  async findById(id: number): Promise<AuthUser | null> {
    const [user] = await this.db.select(publicColumns).from(users).where(eq(users.id, id));
    return user ?? null;
  }

  async findCredentials(email: string): Promise<{ user: AuthUser; passwordHash: string } | null> {
    const [row] = await this.db
      .select({ ...publicColumns, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email));
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async updatePasswordHash(id: number, passwordHash: string): Promise<void> {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
}
```

> Why insert-then-catch instead of "check if the email exists, then insert"? Two sign-ups
> arriving at the same moment would both pass the check. The unique index can't be fooled.

**`src/auth/credentials.service.ts`**: register and check passwords.

```ts
import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { AuthUser } from './auth-user.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async register(email: string, password: string): Promise<AuthUser> {
    return this.users.create(email, await this.passwordHasher.hash(password));
  }

  /** The user, or null when the email or the password is wrong. */
  async verify(email: string, password: string): Promise<AuthUser | null> {
    const found = await this.users.findCredentials(email);
    // With no account, verify() checks a dummy hash, so timing doesn't reveal which emails exist.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found) return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }
}
```

> A classic mistake is `if (!user) throw ...` **before** checking the password. Unknown emails
> then answer faster, and an attacker can time responses to learn who has an account.

**`src/auth/jwt-auth.provider.ts`**: reads `Authorization: Bearer <token>` on every request.

```ts
import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import type { AuthUser } from './auth-user.js';
import { UsersRepository } from './users.repository.js';

/** Accepts `Authorization: Bearer <access token>` issued by POST /auth/token. */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super(); // verifies with AuthModule's accessToken options
    registry.registerProvider(this);
  }

  /** Loads the user on every request, so a deleted account stops working at once. */
  validate({ sub }: JwtClaims) {
    const id = Number(sub);
    return Number.isSafeInteger(id) && id > 0 ? this.users.findById(id) : null;
  }
}
```

**`src/auth/auth.schemas.ts`**: what a valid request body looks like.

```ts
import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.object({
  email,
  // Strength rules apply at sign-up only, so passwords set under older rules still sign in.
  password: z.string().min(8).max(256),
});
export type Register = z.infer<typeof registerSchema>;

export const signInSchema = z.object({
  email,
  password: z.string().min(1).max(256),
});
export type SignIn = z.infer<typeof signInSchema>;
```

**`src/auth/auth.controller.ts`**

```ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import type { AuthUser } from './auth-user.js';
import { registerSchema, signInSchema, type Register, type SignIn } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
  ) {}

  @Public()
  @Post('register')
  register(@Body({ schema: registerSchema }) body: Register): Promise<AuthUser> {
    return this.credentials.register(body.email, body.password);
  }

  @Public()
  @Post('token')
  @HttpCode(200) // creates nothing
  async token(@Body({ schema: signInSchema }) body: SignIn) {
    const user = await this.credentials.verify(body.email, body.password);
    // Same answer for an unknown email and a wrong password.
    if (!user) throw new UnauthorizedException('Invalid email or password');
    return this.tokens.issue(String(user.id), { method: 'password' }); // { accessToken, expiresIn }
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }
}
```

> `@Post()` answers **201 Created** by default. Sign-in creates nothing, so it's set to 200.

**`src/auth/auth.module.ts`**

```ts
import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { authConfig } from '../config/config.js';
import './auth-user.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { UsersRepository } from './users.repository.js';

/**
 * Puts every route behind a bearer token (a global guard); `@Public()` opens one.
 * Clients get a token from POST /auth/token and sign in again when it expires.
 */
@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      useFactory: () => ({
        accessToken: { key: authConfig().JWT_SECRET, ttl: '1h' },
        // No refresh tokens: they'd need a database-backed store before production.
        refreshToken: false,
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [UsersRepository, CredentialsService, JwtAuth],
})
export class AuthModule {}
```

---

## Step 6: Files

**`src/files/files.constants.ts`**

```ts
/** Largest upload accepted; bigger ones get a 413 and nothing is stored. */
export const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MiB

/**
 * Types accepted, detected from the file's bytes (not the client's claim): anything else gets
 * a 415 before a byte is written. These have built-in detection in @nestjs/storage; a type
 * without a signature (CSV, plain text) also needs `detectContentType` in the upload options.
 */
export const ALLOWED_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'application/pdf',
];

/** The multipart field the file is sent in. */
export const UPLOAD_FIELD = 'file';
```

**`src/files/files.repository.ts`**: every query includes `ownerId`, so one user can never
reach another's file.

```ts
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { files, type FileRow, type NewFileRow } from '../db/schema.js';

/** Every query is scoped by owner: another user's file is simply not found. */
@Injectable()
export class FilesRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(values: NewFileRow): Promise<FileRow> {
    const [row] = await this.db.insert(files).values(values).returning();
    return row;
  }

  async findOwned(ownerId: number, id: number): Promise<FileRow | null> {
    const [row] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.id, id), eq(files.ownerId, ownerId)));
    return row ?? null;
  }

  /** Fetches limit + 1 rows: the extra one says there's a next page. */
  async page(ownerId: number, limit: number, after?: number) {
    const rows = await this.db
      .select()
      .from(files)
      .where(and(eq(files.ownerId, ownerId), after ? gt(files.id, after) : undefined))
      .orderBy(asc(files.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items[items.length - 1].id : null };
  }

  async deleteOwned(ownerId: number, id: number): Promise<FileRow | null> {
    const [row] = await this.db
      .delete(files)
      .where(and(eq(files.id, id), eq(files.ownerId, ownerId)))
      .returning();
    return row ?? null;
  }
}
```

> **Cursor paging**: the client sends back `nextCursor` as `?after=`. Unlike `?page=3`
> (OFFSET), it doesn't skip or repeat rows when files are added in between.

**`src/files/files.service.ts`**: the rules: keep S3 and the database in step.

```ts
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { StorageDisk, type StoredUpload } from '@nestjs/storage';
import type { FileRow } from '../db/schema.js';
import { FilesRepository } from './files.repository.js';

export interface FileResponse {
  id: number;
  name: string;
  contentType: string;
  size: number;
  createdAt: Date;
}

/** What clients see: no owner id, no storage key. */
export function toFileResponse(row: FileRow): FileResponse {
  return {
    id: row.id,
    name: row.name,
    contentType: row.contentType,
    size: row.size,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly files: FilesRepository,
    private readonly disk: StorageDisk,
  ) {}

  /** Records an upload that is already in storage; removes the object if that fails. */
  async record(ownerId: number, upload: StoredUpload): Promise<FileRow> {
    try {
      return await this.files.create({
        ownerId,
        storageKey: upload.key,
        name: cleanFileName(upload.originalname),
        contentType: upload.contentType,
        size: upload.size,
      });
    } catch (error) {
      await this.deleteObject(upload.key);
      throw error;
    }
  }

  async get(ownerId: number, id: number): Promise<FileRow> {
    const row = await this.files.findOwned(ownerId, id);
    if (!row) throw new NotFoundException('File not found');
    return row;
  }

  list(ownerId: number, limit: number, after?: number) {
    return this.files.page(ownerId, limit, after);
  }

  /** The record goes first, so a file is never listed without its object behind it. */
  async remove(ownerId: number, id: number): Promise<void> {
    const row = await this.files.deleteOwned(ownerId, id);
    if (!row) throw new NotFoundException('File not found');
    await this.deleteObject(row.storageKey);
  }

  /** A failed cleanup leaves an unreferenced object: log it rather than fail the request. */
  private async deleteObject(key: string) {
    try {
      await this.disk.delete(key);
    } catch (error) {
      this.logger.error(`Could not delete stored object ${key}`, error instanceof Error ? error.stack : error);
    }
  }
}

/** Display name only: drop control characters and any path, cap the length. */
function cleanFileName(name: string): string {
  // oxlint-disable-next-line no-control-regex
  const base = name.replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop()?.trim() ?? '';
  return base.slice(0, 255) || 'file';
}
```

> Two systems (S3 and Postgres) can't share one transaction, so the order matters:
> **upload**: S3 first, then the row (if the row fails, delete the object);
> **delete**: row first, then S3 (if S3 fails, the user still sees the file gone).

**`src/files/files.schemas.ts`**

```ts
import { z } from 'zod';

// Ids are PostgreSQL integers.
export const fileIdSchema = z.coerce.number().int().positive().max(2_147_483_647);

export const listFilesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** The `nextCursor` from the previous page. */
  after: fileIdSchema.optional(),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;
```

> URL params are always strings (`"42"`). `z.coerce.number()` turns them into numbers and
> rejects `"abc"` with a 400.

**`src/files/files.controller.ts`**

```ts
import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '@nestjs/authentication';
import { serveFile, StorageDisk, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import type { Request, Response } from 'express';
import { ALLOWED_CONTENT_TYPES, MAX_FILE_SIZE, UPLOAD_FIELD } from './files.constants.js';
import { fileIdSchema, listFilesQuerySchema, type ListFilesQuery } from './files.schemas.js';
import { FilesService, toFileResponse } from './files.service.js';

@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly disk: StorageDisk,
  ) {}

  /**
   * multipart/form-data with the file in the `file` field. The guard runs first, so nothing is
   * stored for an anonymous caller; the type and size are checked while it streams to S3.
   */
  @Post()
  @UseInterceptors(
    FileInterceptor(UPLOAD_FIELD, {
      storage: uploadToDisk({ contentTypes: ALLOWED_CONTENT_TYPES }),
      limits: { fileSize: MAX_FILE_SIZE, files: 1 },
    }),
  )
  async upload(@UploadedFile() file: StoredUpload | undefined, @CurrentUser('id') userId: number) {
    if (!file) throw new BadRequestException(`Send the file in a multipart field named "${UPLOAD_FIELD}"`);
    return toFileResponse(await this.files.record(userId, file));
  }

  @Get()
  async list(@Query({ schema: listFilesQuerySchema }) query: ListFilesQuery, @CurrentUser('id') userId: number) {
    const page = await this.files.list(userId, query.limit, query.after);
    return { items: page.items.map(toFileResponse), nextCursor: page.nextCursor };
  }

  @Get(':id')
  async findOne(@Param('id', { schema: fileIdSchema }) id: number, @CurrentUser('id') userId: number) {
    return toFileResponse(await this.files.get(userId, id));
  }

  /** Streams the object from S3 through the app, with Range and ETag support. */
  @Get(':id/download')
  async download(
    @Param('id', { schema: fileIdSchema }) id: number,
    @CurrentUser('id') userId: number,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.files.get(userId, id);
    return serveFile(this.disk, file.storageKey, { req, res, filename: file.name });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: fileIdSchema }) id: number, @CurrentUser('id') userId: number) {
    await this.files.remove(userId, id);
  }
}
```

> `uploadToDisk` streams the upload straight to S3: the file is never held whole in memory.
> It reads the first bytes to detect the real type (a `.png` that is really a script gets a
> 415), and stops at `MAX_FILE_SIZE` with a 413.

**`src/files/files.module.ts`**

```ts
import { Module } from '@nestjs/common';
import { FilesController } from './files.controller.js';
import { FilesRepository } from './files.repository.js';
import { FilesService } from './files.service.js';

@Module({
  controllers: [FilesController],
  providers: [FilesRepository, FilesService],
})
export class FilesModule {}
```

---

## Step 7: Wire it together

**`src/app.module.ts`**: replace the whole file with:

```ts
import { join } from 'node:path';
import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { createObserveModule } from '@nestjs/observe';
import { S3Disk, StorageModule } from '@nestjs/storage';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { databaseConfig, storageConfig } from './config/config.js';
import { FilesModule } from './files/files.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

/** Generated by drizzle-kit; the same path from src/ (tests) and dist/ (build). */
export const MIGRATIONS_FOLDER = join(import.meta.dirname, '..', 'drizzle');

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'file-upload-service',
    }),
    DrizzleModule.forRootAsync({
      useFactory: async () => {
        const db = drizzle(databaseConfig().DATABASE_URL);
        // Applies pending migrations before anything can query. With several instances
        // starting at once, run `npx drizzle-kit migrate` as a release step instead.
        await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
        return { db };
      },
    }),
    StorageModule.forRootAsync({
      useFactory: () => {
        const s3 = storageConfig();
        return {
          disks: {
            uploads: new S3Disk({
              bucket: s3.S3_BUCKET,
              region: s3.S3_REGION,
              endpoint: s3.S3_ENDPOINT,
              forcePathStyle: s3.S3_FORCE_PATH_STYLE,
              prefix: 'uploads/',
            }),
          },
          default: 'uploads',
        };
      },
    }),
    // Before any module that relies on its global guard.
    AuthModule,
    FilesModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Validates every parameter that declares a `schema` (Zod); bad input is a 400.
    { provide: APP_PIPE, useValue: new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
```

**`src/app.controller.ts`**: once auth is on, **every** route needs a token. Open the sample
route with `@Public()`:

```ts
import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Public() // everything else requires a bearer token
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
```

Check it compiles: `npx tsc --noEmit`.

---

## Step 8: Tests

These run the real app against an in-memory Postgres and an in-memory disk, so they need
neither Docker nor S3.

**`test/create-test-app.ts`**

```ts
import { PGlite } from '@electric-sql/pglite';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InMemoryDisk, STORAGE_MODULE_OPTIONS } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { App } from 'supertest/types.js';
import { AppModule, MIGRATIONS_FOLDER } from '../src/app.module.js';

/**
 * The real app on an in-memory PostgreSQL (PGlite, same migrations) and an in-memory disk,
 * so tests need neither Docker nor S3.
 */
export async function createTestApp() {
  process.env.JWT_SECRET ??= 'test-secret-that-is-at-least-32-bytes-long';

  const client = new PGlite();
  const db = drizzle({ client });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  const disk = new InMemoryDisk();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // @nestjs/drizzle's options token: hand it the test database instead of node-postgres.
    .overrideProvider('DrizzleModuleOptions')
    .useValue({ db, autoCloseConnection: false })
    .overrideProvider(STORAGE_MODULE_OPTIONS)
    .useValue({ disks: { uploads: disk }, default: 'uploads' })
    // The default hash cost (~0.3 s each) would slow every sign-up and sign-in.
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }))
    .compile();

  const app: INestApplication<App> = moduleRef.createNestApplication();
  await app.init();

  return {
    app,
    disk,
    close: async () => {
      await app.close();
      await client.close();
    },
  };
}
```

**`test/app.e2e-spec.ts`**: replace with:

```ts
import request from 'supertest';
import { createTestApp } from './create-test-app.js';

describe('AppController (e2e)', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>;

  beforeEach(async () => {
    testApp = await createTestApp();
  });

  afterEach(async () => {
    await testApp.close();
  });

  it('/ (GET) is public', () => {
    return request(testApp.app.getHttpServer()).get('/').expect(200);
  });
});
```

**`test/files.e2e-spec.ts`** and **`src/files/files.service.spec.ts`**: these two are long;
copy them from the finished project rather than typing them, then read through each `it(...)`:
each one is a rule from the steps above (owner-only access, 401 without a token, 415 for a
fake PNG, cleanup when the database insert fails, ...).

Run them:

```bash
npm test          # unit tests (src/**/*.spec.ts)
npm run test:e2e  # end-to-end tests (test/**/*.e2e-spec.ts)
```

---

## Step 9: Run it for real

1. Start **Docker Desktop**, then:
   ```bash
   npm run services:up
   ```
2. Start the app (it applies the migration on first start):
   ```bash
   npm run start:dev
   ```
3. Try it (PowerShell: use `curl.exe`, not `curl`):
   ```bash
   # sign up
   curl.exe -X POST http://localhost:3000/auth/register -H "Content-Type: application/json" -d "{\"email\":\"me@example.com\",\"password\":\"a-long-password\"}"

   # sign in: copy the accessToken from the answer
   curl.exe -X POST http://localhost:3000/auth/token -H "Content-Type: application/json" -d "{\"email\":\"me@example.com\",\"password\":\"a-long-password\"}"

   # upload (any PNG, JPEG or PDF on your machine)
   curl.exe -X POST http://localhost:3000/files -H "Authorization: Bearer <token>" -F "file=@C:/path/to/picture.png"

   # list, download, delete
   curl.exe http://localhost:3000/files -H "Authorization: Bearer <token>"
   curl.exe http://localhost:3000/files/1/download -H "Authorization: Bearer <token>" -o downloaded.png
   curl.exe -X DELETE http://localhost:3000/files/1 -H "Authorization: Bearer <token>"
   ```
4. See the stored objects in the MinIO console: http://localhost:9001 (user and password
   `minioadmin`), bucket `uploads`.

## Moving to real AWS S3 later

No code changes. In `.env`: delete `S3_ENDPOINT`, set `S3_FORCE_PATH_STYLE=false`, your
`S3_REGION` and `S3_BUCKET`, and an IAM user's keys in `AWS_ACCESS_KEY_ID` /
`AWS_SECRET_ACCESS_KEY` with `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and
`s3:ListBucket` on that bucket.
