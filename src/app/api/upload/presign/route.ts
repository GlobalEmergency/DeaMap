import { randomUUID } from "node:crypto";

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextRequest, NextResponse } from "next/server";

import { createRateLimiter } from "@/lib/rate-limit";
import { COMMUNITY_PHOTO_FOLDER } from "@/lib/photo-origin";
import { getS3PresignClient, getS3BucketName, getS3Region } from "@/lib/s3";
import { buildS3Url } from "@/lib/s3-utils";

const EXTENSIONS = new Map([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const PRESIGN_EXPIRES_IN = 300; // 5 minutes

/** Rate limiter: 15 presigned URLs per hour per IP */
const presignRateLimiter = createRateLimiter("presign-upload", {
  maxRequests: 15,
  windowMs: 60 * 60 * 1000,
});

/**
 * POST /api/upload/presign
 *
 * Returns a presigned S3 PUT URL so the client can upload directly to S3,
 * bypassing the Vercel serverless function body-size limit (4.5 MB).
 *
 * Needs a session (enforced by the middleware). The folder and the file name
 * are chosen here, and the size is part of the signature.
 *
 * Request body: { contentType: string, size: number }
 * Response:     { uploadUrl: string, publicUrl: string, key: string }
 */
export async function POST(request: NextRequest) {
  try {
    const rateLimitResponse = presignRateLimiter(request);
    if (rateLimitResponse) return rateLimitResponse;

    const { contentType, size } = await request.json();

    const extension = EXTENSIONS.get(contentType);
    if (!extension) {
      return NextResponse.json(
        { error: `Invalid content type. Allowed: ${[...EXTENSIONS.keys()].join(", ")}` },
        { status: 400 }
      );
    }

    if (!Number.isInteger(size) || size <= 0 || size > MAX_SIZE_BYTES) {
      return NextResponse.json({ error: "Invalid size" }, { status: 400 });
    }

    const bucketName = getS3BucketName();
    const region = getS3Region();

    const key = `${COMMUNITY_PHOTO_FOLDER}/${randomUUID()}.${extension}`;

    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
      ACL: "public-read",
    });

    const uploadUrl = await getSignedUrl(getS3PresignClient(), command, {
      expiresIn: PRESIGN_EXPIRES_IN,
      signableHeaders: new Set(["content-type", "content-length"]),
    });

    const publicUrl = buildS3Url(bucketName, region, key);

    return NextResponse.json({
      uploadUrl,
      publicUrl,
      key,
      maxSizeBytes: MAX_SIZE_BYTES,
      success: true,
    });
  } catch (error) {
    console.error("Error generating presigned URL:", error);
    return NextResponse.json({ error: "Error generating upload URL" }, { status: 500 });
  }
}
