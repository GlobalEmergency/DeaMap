/** Pages that signing in may send the visitor back to. A closed list, on purpose. */
const RETURN_PATHS = ["/dea/new-simple"];

/** Marks the visit that comes back from signing in */
export const RETURN_MARK = "retomar";

function requestedPath(search: string): string | null {
  const requested = new URLSearchParams(search).get("volver");
  return requested && RETURN_PATHS.includes(requested) ? requested : null;
}

/** Where to go once signed in */
export function returnPath(search: string): string {
  const path = requestedPath(search);
  return path ? `${path}?${RETURN_MARK}=1` : "/";
}

/** Link between signing in and registering that keeps the destination */
export function keepReturnPath(page: "/login" | "/register", search: string): string {
  const path = requestedPath(search);
  return path ? `${page}?volver=${path}` : page;
}
