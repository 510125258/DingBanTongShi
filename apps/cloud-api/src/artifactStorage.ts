import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Content-addressed artifact storage for run evidence (failure screenshots,
 * diagnostic bundles). The local driver keeps files under a directory that can
 * be mounted from an object-storage gateway; the interface leaves room for an
 * S3 driver without touching the API.
 */
export interface ArtifactStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

function safeSegments(key: string): string[] {
  const segments = key.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error('artifact key must not be empty');
  }
  for (const segment of segments) {
    if (!/^[A-Za-z0-9._-]+$/.test(segment) || segment === '.' || segment === '..') {
      throw new Error(`invalid artifact key segment: ${segment}`);
    }
  }
  return segments;
}

export function openLocalArtifactStorage(root: string): ArtifactStorage {
  const base = resolve(root);
  return {
    async put(key, data) {
      const file = join(base, ...safeSegments(key));
      if (!file.startsWith(`${base}${sep}`)) {
        throw new Error('artifact path escapes the storage root');
      }
      await mkdir(dirname(file), { recursive: true });
      const temporary = `${file}.tmp-${process.pid}`;
      await writeFile(temporary, data);
      await rename(temporary, file);
    },
    async get(key) {
      const file = join(base, ...safeSegments(key));
      if (!file.startsWith(`${base}${sep}`)) return null;
      try {
        return await readFile(file);
      } catch {
        return null;
      }
    },
    async delete(key) {
      const file = join(base, ...safeSegments(key));
      if (!file.startsWith(`${base}${sep}`)) return;
      await rm(file, { force: true });
    },
  };
}

export interface S3ArtifactOptions {
  bucket: string;
  region?: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  prefix?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export function openS3ArtifactStorage(options: S3ArtifactOptions): ArtifactStorage {
  const client = new S3Client({
    region: options.region || 'us-east-1',
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    ...(options.forcePathStyle ? { forcePathStyle: true } : {}),
    ...(options.accessKeyId && options.secretAccessKey
      ? {
          credentials: {
            accessKeyId: options.accessKeyId,
            secretAccessKey: options.secretAccessKey,
          },
        }
      : {}),
  });
  const prefix = (options.prefix || 'dingbantongshi').replace(/^\/+|\/+$/g, '');
  const objectKey = (key: string) => (prefix ? `${prefix}/${key}` : key);
  return {
    async put(key, data) {
      await client.send(
        new PutObjectCommand({ Bucket: options.bucket, Key: objectKey(key), Body: data }),
      );
    },
    async get(key) {
      try {
        const result = await client.send(
          new GetObjectCommand({ Bucket: options.bucket, Key: objectKey(key) }),
        );
        if (!result.Body) return null;
        return Buffer.from(await result.Body.transformToByteArray());
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === 'NoSuchKey' || name === 'NotFound') return null;
        throw error;
      }
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: options.bucket, Key: objectKey(key) }));
    },
  };
}
