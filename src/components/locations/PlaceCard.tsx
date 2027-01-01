import Link from "next/link";

/**
 * Link to a city in a long list. Its look (icons included) lives in globals.css so that pages with
 * hundreds of cards stay light; prefetch is off for the same reason.
 */
export function PlaceCard({ href, name, detail }: { href: string; name: string; detail: string }) {
  return (
    <Link href={href} prefetch={false} className="place-card">
      <h3>{name}</h3>
      <p>{detail}</p>
    </Link>
  );
}
