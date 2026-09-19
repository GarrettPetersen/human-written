import { describe, expect, it } from "vitest";
import { injectSharedMetadata, sharedDescription } from "./sharedMeta";

describe("shared document metadata", () => {
  it("turns markdown into a concise document description", () => {
    expect(sharedDescription("document", "# A heading\n\nA [linked idea](https://example.com) with **emphasis**.", "Ada"))
      .toBe("A document by Ada. A heading A linked idea with emphasis.");
  });

  it("uses thread text without exposing its stored JSON", () => {
    const content = JSON.stringify([{ id: "one", text: "First post." }, { id: "two", text: "Second post." }]);
    expect(sharedDescription("thread", content, "Ada"))
      .toBe("An 𝕏 thread by Ada. First post. Second post.");
  });

  it("escapes user content in social metadata", () => {
    const shell = '<html><head><meta name="description" content="old" /><!-- social-card:start --><meta property="og:title" content="Old" /><!-- social-card:end --><title>Old</title></head><body></body></html>';
    const result = injectSharedMetadata(shell, {
      title: 'Notes <&> "draft"',
      description: 'By A&B. "Read it."',
      canonicalUrl: "https://humanpenned.com/shared/a?b=1&c=2",
      imageUrl: "https://humanpenned.com/shared/a/card/2.png",
      imageAlt: 'Preview of Notes <&> "draft".',
    });
    expect(result).toContain("<title>Notes &lt;&amp;&gt; &quot;draft&quot; — Human Penned</title>");
    expect(result).toContain('property="og:title" content="Notes &lt;&amp;&gt; &quot;draft&quot; — Human Penned"');
    expect(result).toContain("a?b=1&amp;c=2");
    expect(result).toContain('name="twitter:card" content="summary_large_image"');
    expect(result).toContain('name="robots" content="noindex"');
    expect(result).not.toContain("nofollow");
    expect(result).toContain('property="og:image:secure_url"');
    expect(result).toContain("Preview of Notes &lt;&amp;&gt; &quot;draft&quot;.");
    expect(result).not.toContain('property="og:title" content="Old"');
    expect(result).not.toContain("Notes <&>");
  });
});
