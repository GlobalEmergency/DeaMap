/**
 * Rough boxes [south, north, west, east] to discard stored points that cannot be right. Countries
 * with territories far away (France) have none: nothing can be told from the point.
 */
export const COUNTRY_BOUNDS = new Map<string, [number, number, number, number]>([
  // Mainland Spain, the islands, Ceuta and Melilla.
  ["ES", [27.5, 44, -18.3, 4.5]],
  ["UY", [-35.8, -30, -58.6, -53]],
  ["AT", [46.3, 49.1, 9.5, 17.2]],
  ["BE", [49.4, 51.6, 2.5, 6.5]],
  ["CH", [45.8, 47.9, 5.9, 10.6]],
  ["DE", [47.2, 55.1, 5.8, 15.1]],
]);
