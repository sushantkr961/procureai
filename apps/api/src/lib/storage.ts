import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
}

export interface S3Options {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/** S3-compatible storage (SeaweedFS locally, AWS S3 in production). */
export async function s3Storage(opts: S3Options): Promise<ObjectStorage> {
  const client = new S3Client({
    endpoint: opts.endpoint,
    region: opts.region,
    forcePathStyle: true,
    credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: opts.bucket }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: opts.bucket }));
  }
  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: opts.bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: opts.bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    },
  };
}

export function memoryStorage(): ObjectStorage & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    async put(key, body) {
      objects.set(key, body);
    },
    async get(key) {
      const b = objects.get(key);
      if (!b) throw new Error("Not found");
      return b;
    },
  };
}
