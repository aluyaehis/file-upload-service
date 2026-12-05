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
