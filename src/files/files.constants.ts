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
