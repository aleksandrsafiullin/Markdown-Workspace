import { describe, expect, it } from "vitest";
import { enforceShikiStylePolicy, highlightCodeForExport } from "./shiki-export";

describe("shiki-export", () => {
  it("exports fenced code without dangerous style payloads", async () => {
    const html = await highlightCodeForExport("const x = 1;", "javascript", false);
    expect(html).toMatch(/<pre|<code/i);
    expect(html).not.toContain("url(javascript:");
    expect(html).not.toContain("expression(");
    const styles = [...html.matchAll(/\sstyle=(["'])([\s\S]*?)\1/gi)].map(
      (m) => m[2] ?? "",
    );
    for (const style of styles) {
      expect(style).not.toMatch(/url\s*\(|expression\s*\(|javascript:/i);
    }
  });

  it("strips injected malicious styles fail-closed", () => {
    const dirty = `<pre class="shiki"><code><span style="color:red; background:url(javascript:alert(1))">x</span><span style="font-weight:expression(alert(1))">y</span></code></pre>`;
    const clean = enforceShikiStylePolicy(dirty);
    expect(clean).not.toContain("url(javascript:");
    expect(clean).not.toContain("expression(");
  });
});
