import type { Metadata } from "next";
import type { ReactNode } from "react";

/** A private area: never to be listed by search engines. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function PrivateLayout({ children }: { children: ReactNode }) {
  return children;
}
