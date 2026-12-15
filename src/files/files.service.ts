import { Injectable } from "@nestjs/common";
import { randomUUID, UUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service.js";
import { StorageService } from "../storage/storage.service.js";

@Injectable()
export class FileService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly storage: StorageService,
    ) {}

    async upload(file: Express.Multer.File) {
        const storageKey = `originals/${randomUUID()}`;

        await this.storage.upload(storageKey, file.buffer, file.mimetype);

        return this.prisma.file.create({
            data: {
                originalName: file.originalname,
                mimeType: file.mimetype,
                size: file.size,
                storageKey,
            }
        })
    }
}