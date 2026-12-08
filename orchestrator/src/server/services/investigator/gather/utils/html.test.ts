import { describe, expect, it } from "vitest";
import { extractTextFromHtml, fetchPageText } from "./html";

describe("fetchPageText", () => {
  it("refuses private and loopback destinations instead of fetching them", async () => {
    await expect(fetchPageText("http://127.0.0.1:1/")).resolves.toBeNull();
    await expect(
      fetchPageText("http://169.254.169.254/latest/meta-data/"),
    ).resolves.toBeNull();
  });
});

describe("extractTextFromHtml", () => {
  it("keeps block elements on separate lines", () => {
    const { text } = extractTextFromHtml(
      '<main><div class="card"><h3>Anna Schmidt</h3><p>CTO</p></div>' +
        '<div class="card"><h3>Bob Jones</h3><p>Head of Sales</p></div></main>',
    );
    expect(text).toBe("Anna Schmidt\nCTO\n\nBob Jones\nHead of Sales");
  });

  it("adds schema.org people from JSON-LD and ignores invalid blocks", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          name: "Acme",
          founder: [{ "@type": "Person", name: "Max Mustermann" }],
          employee: {
            "@type": "Person",
            name: "Anna Schmidt",
            jobTitle: "CTO",
          },
        },
        { "@type": "Person", name: "No Title" },
      ],
    };
    const { text } = extractTextFromHtml(
      '<script type="application/ld+json">{broken</script>' +
        `<script type="application/ld+json">${JSON.stringify(graph)}</script>` +
        "<main><p>Welcome to Acme.</p></main>",
    );
    expect(text).toBe(
      "Max Mustermann - Founder\nAnna Schmidt - CTO\n\nWelcome to Acme.",
    );
  });

  it("returns absolute links, including navigation links", () => {
    const { links } = extractTextFromHtml(
      '<nav><a href="/our-team"> Our  Team </a></nav><main><p>Hi</p></main>',
      "https://acme.com/about",
    );
    expect(links).toEqual([
      { url: "https://acme.com/our-team", text: "Our Team" },
    ]);
  });
});
