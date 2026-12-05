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
