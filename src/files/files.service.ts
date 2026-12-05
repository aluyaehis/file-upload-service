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
