import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import { openS3ArtifactStorage } from '../src/artifactStorage';

const endpoint = process.env.TEST_S3_ENDPOINT?.trim();
const bucket = process.env.TEST_S3_BUCKET?.trim() || 'dingbantongshi-test';
const accessKeyId = process.env.TEST_S3_ACCESS_KEY?.trim() || 'minioadmin';
const secretAccessKey = process.env.TEST_S3_SECRET?.trim() || 'minioadmin';

describe.skipIf(!endpoint)('S3-compatible artifact storage', () => {
  it('puts, reads and deletes objects under the configured prefix', async () => {
    if (!endpoint) return;
    const client = new S3Client({
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await client
        .send(new CreateBucketCommand({ Bucket: bucket }))
        .catch((error: { name?: string }) => {
          if (error?.name !== 'BucketAlreadyOwnedByYou' && error?.name !== 'BucketAlreadyExists') {
            throw error;
          }
        });
    }

    const storage = openS3ArtifactStorage({
      bucket,
      endpoint,
      forcePathStyle: true,
      prefix: 'tests',
      accessKeyId,
      secretAccessKey,
    });
    const key = `tenant-yunfan/device-yunfan-finance/artifact-test-${Date.now()}`;
    const payload = Buffer.from([1, 2, 3, 4, 5]);
    await storage.put(key, payload);
    expect(await storage.get(key)).toEqual(payload);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });
});
