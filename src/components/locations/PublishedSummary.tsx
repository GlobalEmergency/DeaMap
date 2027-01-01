import { formatDate } from "@/lib/location-seo";

/** The quotable answer at the top of a page, and what it does and does not cover. */
export function PublishedSummary({
  sentence,
  updatedAt,
  total,
}: {
  sentence: string;
  updatedAt: string | null;
  total: number;
}) {
  const date = formatDate(updatedAt);
  return (
    <div className="mb-6 max-w-2xl">
      <p className="text-xl text-blue-100">{sentence}</p>
      <p className="text-sm text-blue-200 mt-2">
        {date && `Última actualización de estos datos en DeaMap: ${date}. `}
        {total === 1
          ? "Es el publicado en DeaMap; puede haber otros que no figuren."
          : "Son los publicados en DeaMap, no todos los que puedan existir."}
      </p>
    </div>
  );
}
