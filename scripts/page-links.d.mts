export function pageLinks(html: string): { path: string; count: number | null }[];
export function titleCount(title: string): number | null;
export function visibleText(html: string): string;
export function jsonLdMismatches(html: string): string[];
