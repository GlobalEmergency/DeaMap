import { describe, expect, it } from "vitest";

import { escapeHtml } from "@/lib/escape-html";

describe("escapeHtml", () => {
  it("escapes markup characters", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe(
      "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;"
    );
    expect(escapeHtml(null)).toBe("");
  });
});
