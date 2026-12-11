import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DeleteObjectCommand, GetObjectCommand,PutObjectCommand,S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

@Injectable()
export class StorageService {
    private readonly s3: S3Client;
    private readonly bucket: string;

    constructor(config: ConfigService) {
        this.s3 = new S3Client({
            endpoint: config.getOrThrow<string>('S3_ENDPOINT'),
            region: config.getOrThrow<string>('S3_REGION'),
            credentials: {
                accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY'),
                secretAccessKey: config.getOrThrow<string>('S3_SECRET_KEY'),
            },
            forcePathStyle: true,
        });
        this.bucket = config.getOrThrow<string>('S3_BUCKET');
    }

    async upload(key: string, body: Buffer, contentType: string): Promise<void> {
        await this.s3.send(
            new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
            }),
        );
    }
    async getPresignedUrl(key: string, expiresIn = 3600): Promise<string> {
        return getSignedUrl(
            this.s3,
            new GetObjectCommand({ Bucket: this.bucket, Key:key }),
            { expiresIn },
        );
    }

    async delete(Key: string): Promise<void> {
        await this.s3.send(
            new DeleteObjectCommand({ Bucket: this.bucket, Key: Key }),
        );
    }
}