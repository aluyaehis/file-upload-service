# File Upload & Processing Service

## About this project
Project #4 of my 20-project backend roadmap. I'm a **backend beginner** learning **NestJS**.
The service accepts image uploads, stores them in S3-compatible storage (MinIO),
saves metadata in Postgres, and generates thumbnails in a background worker.

## How Claude should work with me (important)
- **I write the code myself.** Teach milestone by milestone: explain the concepts first,
  then tell me what to build (tasks + hints), then review my code and help me debug.
- Don't write project code for me unless I explicitly ask. Boilerplate/infra config
  (e.g. docker-compose) is OK to provide, but explain it.
- When reviewing, point out bugs, bad practices and *why*, and suggest improvements.
- Keep explanations beginner-friendly but don't skip the "why".
- I'm on Windows with VS Code; Docker Desktop is installed. Use PowerShell commands.

## Tech stack
| Concern | Choice |
|---|---|
| Framework | NestJS + TypeScript |
| Database | PostgreSQL 16 (Docker) + Prisma ORM |
| Object storage | MinIO (Docker) via `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (`forcePathStyle: true`) |
| Upload parsing | Multer (`FileInterceptor` from `@nestjs/platform-express`) |
| Background jobs | BullMQ + `@nestjs/bullmq` on Redis 7 (Docker) |
| Image processing | Sharp |
| Validation | class-validator, class-transformer, ParseFilePipe |
| Config | `@nestjs/config` + `.env` (validated) |
| Docs | `@nestjs/swagger` at `/docs` |
| Tests | Jest + Supertest |
| Optional | `@bull-board/nestjs` (queue dashboard), `file-type` (magic-byte check) |

## Local infra (docker-compose)
- Postgres: `localhost:5432`, user `app`, password `app`, db `files`
- Redis: `localhost:6379`
- MinIO API: `localhost:9000`, console: `localhost:9001` (minioadmin / minioadmin), bucket `uploads`

## Target API
- `POST /files`: multipart field `file`; validate, upload to MinIO, save row (PENDING), enqueue thumbnail job, return 201
- `POST /files/presign` + `POST /files/:id/complete`: direct-to-storage upload (stretch)
- `GET /files`: paginated list
- `GET /files/:id`: metadata, status, presigned GET URLs (original + thumbnail)
- `DELETE /files/:id`: delete objects + DB row

## Data model
`File { id (uuid), originalName, mimeType, size, storageKey, thumbnailKey?, status (PENDING|PROCESSING|READY|FAILED), error?, createdAt, updatedAt }`

## Module layout
```
src/
  main.ts, app.module.ts
  config/       env validation
  prisma/       PrismaModule + PrismaService
  storage/      StorageModule + StorageService (upload, getPresignedUrl, delete)
  files/        FilesModule, FilesController, FilesService, DTOs
  processing/   ProcessingModule, ThumbnailProcessor (BullMQ WorkerHost + Sharp)
docker-compose.yml, .env.example, prisma/schema.prisma
```

## Milestones (update the status as we go)
1. [ ] **Setup**: `nest new`, docker-compose (postgres, redis, minio + bucket), `.env`/`.env.example`, ConfigModule, port from ConfigService
2. [ ] **Database**: Prisma init, File model, first migration, PrismaService
3. [ ] **Storage service**: S3 client → MinIO; upload, presigned URL, delete
4. [ ] **Upload endpoint**: FileInterceptor, ParseFilePipe (max 5MB, jpeg/png/webp), save metadata
5. [ ] **Read/delete endpoints**: pagination, signed URLs, delete from storage + DB
6. [ ] **Background processing**: BullMQ queue, Sharp 200px WebP thumbnail, retries with exponential backoff, FAILED status
7. [ ] **Hardening**: magic-byte type check, global exception filter, logging, Swagger, Bull Board
8. [ ] **Presigned direct upload** (stretch)
9. [ ] **Tests**: unit tests (mock StorageService) + e2e upload → poll until READY

**Current status:** Milestone 1 in progress.

## Done-when checks
- `docker compose up -d` runs all services; `uploads` bucket visible in the MinIO console
- `npx prisma migrate dev` succeeds
- `npm run start:dev` → Swagger at http://localhost:3000/docs
- Uploading a jpg returns 201 PENDING → becomes READY with a working thumbnail URL
- A .txt file or a file over 5MB returns 400
- `npm test` and `npm run test:e2e` pass