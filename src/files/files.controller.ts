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
