/**
 * Which photo addresses are ours. Compared as plain text against our storage
 * addresses, so nothing that needs interpreting gets through.
 */
import { getS3Region } from "@/lib/s3";
import { buildS3Url } from "@/lib/s3-utils";

/** Folder of the photos attached to the AEDs that the public submits */
export const COMMUNITY_PHOTO_FOLDER = "dea-community";

const NAME = "[A-Za-z0-9_-][A-Za-z0-9._-]*";
const OWN_KEY = new RegExp(`^(${NAME}/)*${NAME}$`);
const FILE_NAME = new RegExp(`^${NAME}$`);

/** The CDN, if there is one, and the direct bucket addresses of older records */
function storageBases(): string[] {
  const bucket = process.env.AWS_S3_BUCKET_NAME;
  if (!bucket) return [];
  const region = getS3Region();
  return [
    buildS3Url(bucket, region, ""),
    `https://${bucket}.s3.${region}.amazonaws.com/`,
    `https://${bucket}.s3-${region}.amazonaws.com/`,
  ];
}

function matches(url: unknown, folder: string, key: RegExp): boolean {
  if (typeof url !== "string") return false;
  return storageBases().some((base) => {
    const start = base + folder;
    return url.startsWith(start) && key.test(url.slice(start.length));
  });
}

export const isOwnStorageUrl = (url: unknown) => matches(url, "", OWN_KEY);

export const isCommunityPhotoUrl = (url: unknown) =>
  matches(url, `${COMMUNITY_PHOTO_FOLDER}/`, FILE_NAME);

/** Records created by these imports may keep the address their photo came from */
const IMPORT_ORIGINS = new Set(["LEGACY_MIGRATION", "CSV_IMPORT", "EXTERNAL_API", "HEALTH_API"]);

export const mayHaveExternalPhotos = (sourceOrigin: string) => IMPORT_ORIGINS.has(sourceOrigin);
