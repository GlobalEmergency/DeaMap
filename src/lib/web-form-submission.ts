/**
 * Recognises the public form sending again what had already arrived, when its
 * answer was lost.
 */
import { createHash } from "node:crypto";

import type { PrismaClient } from "@/generated/client/client";

/** `sync_content_hash` is shared with the syncs: this tells ours apart */
const PREFIX = "web-form:";
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A retry comes minutes later, not days */
const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * What is kept with the AED: one hash of the key, who sends and what is sent.
 * The photos are left out: one may fail at first and go up on the retry.
 */
export function submissionFingerprint(
  body: { submission_id?: unknown; images?: unknown },
  userId: string | null
): string | null {
  const { submission_id: key, images: _photos, ...content } = body;
  if (typeof key !== "string" || !KEY.test(key)) return null;

  const hash = createHash("sha256")
    .update(JSON.stringify([key, userId, content]))
    .digest("hex");
  return PREFIX + hash;
}

/**
 * Whether that submission already created its AED. It answers no more than that:
 * nothing of the record goes back to the sender.
 */
export async function wasReceived(db: Pick<PrismaClient, "aed">, fingerprint: string) {
  const found = await db.aed.count({
    where: {
      created_at: { gte: new Date(Date.now() - REPLAY_WINDOW_MS) },
      sync_content_hash: fingerprint,
    },
  });
  return found > 0;
}
