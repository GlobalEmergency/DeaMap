import type { Prisma } from "@/generated/client/client";
import { filterAedByPublicationMode } from "@/lib/publication-filter";
import type { AedFullData } from "@/lib/publication-filter";

type AedRecord = Prisma.AedGetPayload<{
  include: { location: true; responsible: true; schedule: true; images: true };
}> &
  Partial<Prisma.AedGetPayload<{ include: { devices: true; access_points: true } }>>;

function pick<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, source[key]])) as Pick<T, K>;
}

/**
 * What anyone may read of one AED, from a record loaded with its relations.
 *
 * In FULL mode it is a closed list: every public field is named here. The
 * emergency phone is one of them, because it exists to be called in an emergency.
 */
export function toPublicAedRecord(aed: AedRecord) {
  const filtered = filterAedByPublicationMode(aed as unknown as AedFullData);
  if (!filtered || aed.publication_mode !== "FULL") return filtered;

  return {
    ...pick(aed, [
      "id",
      "code",
      "name",
      "establishment_type",
      "latitude",
      "longitude",
      "country_code",
      "public_notes",
      "is_publicly_accessible",
      "installation_date",
      "last_verified_at",
      "status",
      "published_at",
      "publication_mode",
    ]),
    location:
      aed.location &&
      pick(aed.location, [
        "id",
        "street_type",
        "street_name",
        "street_number",
        "postal_code",
        "city_name",
        "city_code",
        "district_code",
        "district_name",
        "neighborhood_code",
        "neighborhood_name",
        "floor",
        "location_details",
        "access_instructions",
      ]),
    schedule: aed.schedule,
    responsible:
      aed.responsible &&
      pick(aed.responsible, [
        "name",
        "email",
        "phone",
        "alternative_phone",
        "organization",
        "position",
        "department",
      ]),
    images: aed.images.map((image) =>
      pick(image, ["id", "type", "original_url", "processed_url", "thumbnail_url", "order"])
    ),
    devices: aed.devices?.map((device) => pick(device, ["id", "brand", "model", "is_mobile"])),
    access_points: aed.access_points?.map((point) => ({
      ...pick(point, [
        "id",
        "latitude",
        "longitude",
        "type",
        "label",
        "is_primary",
        "restriction_type",
        "available_24h",
        "schedule_notes",
        "floor_difference",
        "has_elevator",
        "estimated_minutes",
        "indoor_steps",
        "emergency_phone",
        "can_deliver_to_entrance",
        "verified",
      ]),
      images: "images" in point ? point.images : undefined,
    })),
  };
}
