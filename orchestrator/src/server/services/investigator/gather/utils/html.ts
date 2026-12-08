import { requestTimeout } from "@infra/errors";
import { fetchManualJobPage } from "@server/services/manualJobPage";
import { JSDOM } from "jsdom";

export type PageTextContent = {
  title: string;
  description: string;
  text: string;
  // Absolute link targets with their anchor text, nav/header links included.
  links: PageLink[];
};

export type PageLink = { url: string; text: string };

const BLOCKED_HOSTS = ["linkedin.com", "indeed.com"] as const;

// Elements whose boundaries become line breaks, so a team card
// "<h3>Anna Schmidt</h3><p>CTO</p>" reads "Anna Schmidt\nCTO", not "Anna SchmidtCTO".
const BLOCK_ELEMENTS =
  "p, div, li, h1, h2, h3, h4, h5, h6, br, td, th, tr, section, article, dt, dd, figcaption";
const MAX_JSON_LD_CHARS = 200_000;
const MAX_JSON_LD_PEOPLE = 50;
const MAX_JSON_LD_NODES = 5_000;
const MAX_LINKS = 500;

function getHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isBlockedHost(url: string): boolean {
  const hostname = getHostname(url);
  if (!hostname) return false;
  return BLOCKED_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}

export async function fetchPageText(
  url: string,
  opts: { timeoutMs?: number; maxChars?: number } = {},
): Promise<PageTextContent | null> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxChars = opts.maxChars ?? 40_000;
  const signal = AbortSignal.timeout(timeoutMs);

  let html: string;
  try {
    // Shared guard: public destinations only (DNS-checked), capped redirects and body size.
    html = await fetchManualJobPage(url, signal);
  } catch {
    if (signal.aborted) {
      throw requestTimeout(
        `Investigator fetch timed out after ${timeoutMs}ms for ${url}.`,
      );
    }
    return null;
  }

  const extracted = extractTextFromHtml(html, url);
  if (!extracted.text) return null;

  return {
    title: extracted.title,
    description: extracted.description,
    text: extracted.text.slice(0, maxChars),
    links: extracted.links,
  };
}

export function extractTextFromHtml(
  html: string,
  baseUrl?: string,
): PageTextContent {
  // With a base URL, JSDOM resolves relative hrefs for us.
  const dom = new JSDOM(html, baseUrl ? { url: baseUrl } : undefined);
  const document = dom.window.document;

  const title = document.querySelector("title")?.textContent?.trim() ?? "";
  const description =
    document
      .querySelector('meta[name="description"]')
      ?.getAttribute("content")
      ?.trim() ?? "";

  const jsonLdPeople = extractJsonLdPeople(document);
  // Read before nav/header are removed: that is where "Team" links live.
  const links = [...document.querySelectorAll("a[href]")]
    .slice(0, MAX_LINKS)
    .map((a) => ({
      url: (a as HTMLAnchorElement).href,
      text: a.textContent?.replace(/\s+/g, " ").trim() ?? "",
    }));

  const elementsToRemove = document.querySelectorAll(
    "script, style, nav, header, footer, aside, iframe, noscript, " +
      '[role="navigation"], [role="banner"], [role="contentinfo"], ' +
      ".nav, .navbar, .header, .footer, .sidebar, .menu, .cookie, .popup, .modal, .ad, .advertisement",
  );
  elementsToRemove.forEach((el) => {
    el.remove();
  });

  const mainContent =
    document.querySelector(
      'main, [role="main"], article, ' +
        ".content, .post, .article, .story, .press-release, .team, .about, .careers, " +
        "#content, #main, #about, #team, #careers",
    ) || document.body;

  for (const el of mainContent?.querySelectorAll(BLOCK_ELEMENTS) ?? []) {
    el.after("\n");
  }

  // Structured people go first so excerpt truncation cannot drop them.
  let text = [jsonLdPeople.join("\n"), mainContent?.textContent || ""]
    .filter(Boolean)
    .join("\n\n");
  text = text
    .replace(/[\t ]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n\s*\n/g, "\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, description, text, links };
}

// schema.org Person nodes as "Name - jobTitle" lines; founders without a
// jobTitle become "Name - Founder". Invalid or oversized blocks are skipped.
function extractJsonLdPeople(document: Document): string[] {
  const lines = new Set<string>();
  let visited = 0;

  const visit = (node: unknown, role: string | null): void => {
    if (!node || typeof node !== "object") return;
    if (lines.size >= MAX_JSON_LD_PEOPLE || visited++ >= MAX_JSON_LD_NODES) {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, role);
      return;
    }
    const record = node as Record<string, unknown>;
    const types = [record["@type"]].flat();
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (name && types.includes("Person")) {
      const jobTitle =
        typeof record.jobTitle === "string" ? record.jobTitle.trim() : "";
      const title = jobTitle || role;
      if (title) lines.add(`${name} - ${title}`);
    }
    for (const [key, value] of Object.entries(record)) {
      visit(value, key === "founder" ? "Founder" : null);
    }
  };

  for (const script of document.querySelectorAll(
    'script[type="application/ld+json"]',
  )) {
    const raw = script.textContent ?? "";
    if (raw.length > MAX_JSON_LD_CHARS) continue;
    try {
      visit(JSON.parse(raw), null);
    } catch {
      // Broken JSON-LD is common; the page text still gets extracted.
    }
  }

  return [...lines];
}
