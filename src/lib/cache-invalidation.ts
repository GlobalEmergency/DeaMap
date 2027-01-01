/**
 * On-demand cache invalidation for AED data.
 *
 * revalidatePath only works on ISR pages and fetch-cached data — NOT on
 * API route handlers that set their own Cache-Control headers. Route
 * handler freshness is managed by TTLs in cache-headers.ts.
 *
 * The sitemap and the location pages render on request from one cached place
 * index, so expiring its tag is all they need.
 */

import { revalidatePath, revalidateTag } from "next/cache";

import { PLACES_TAG } from "@/lib/places";

/**
 * Expire the place index at once: the next visit reads the database again. (updateTag is only
 * available in Server Actions.) Never makes the write that triggered it fail.
 */
export function invalidatePlaces(): void {
  try {
    revalidateTag(PLACES_TAG, { expire: 0 });
  } catch (error) {
    console.warn("Place index not invalidated:", error);
  }
}

/**
 * Invalidate caches after a single AED is created or updated.
 * Internal API routes rely on their 5 min TTL for natural freshness.
 */
export function invalidateAedCaches(aedId: string): void {
  revalidatePath(`/api/v1/aeds/${aedId}`, "page");
  revalidatePath("/api/v1/aeds/stats", "page");
  invalidatePlaces();
}

/**
 * Invalidate ALL AED caches. Use for bulk operations
 * (imports, batch deletes, bulk publication changes, AED deletion).
 */
export function invalidateAllAedCaches(): void {
  // Public API v1 endpoints
  revalidatePath("/api/v1/aeds/stats", "page");
  revalidatePath("/api/v1/aeds/nearby", "page");
  invalidatePlaces();
}
