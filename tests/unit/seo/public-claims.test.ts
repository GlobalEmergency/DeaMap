import { readdirSync, readFileSync } from "fs";
import { join } from "path";

import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

describe("public texts", () => {
  const files = [
    ...readdirSync(join(process.cwd(), "src/i18n/dictionaries")).map(
      (f) => `src/i18n/dictionaries/${f}`
    ),
    "public/llms.txt",
    "public/llms-full.txt",
    "public/.well-known/ai-plugin.json",
  ];

  it.each(files)("shouldNotClaimFiftyThousandAeds %s", (file) => {
    expect(read(file)).not.toMatch(/50[.,\s]?000|\b50k\b/i);
  });

  it("shouldNotNameCitiesWithoutPublishedData", () => {
    expect(read("public/llms-full.txt")).not.toMatch(/Sevilla|Valencia\b/);
  });
});
