import { readFile, writeFile, cp } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const OUT = join(ROOT, "dist");
const PORT = Number(process.env.PORT) || 4000;
const ROW_SEPARATOR = " · ";
const SHORT_LABEL_LENGTH = 8;
const REQUIRED_FIELDS = ["title", "role", "description", "location", "url"];
const RESUME_FIELDS = ["title", "headline", "description"];
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
const PROFILE_HOSTS = ["github.com", "linkedin.com", "x.com", "twitter.com", "scholar.google.com"];
const GENERATED_FILES = new Set(["index.html", "resume.html", "llms.txt", "robots.txt", "sitemap.xml"]);
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

/**
 * Escapes text for safe use inside HTML content and attribute values.
 *
 * @param {string} text - Raw text
 * @returns {string} Escaped text
 */
const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Renders inline markdown and dims any " · " separators.
 *
 * @param {string} text - Inline markdown
 * @returns {string} HTML
 */
const renderInline = (text) =>
  marked.parseInline(text).replaceAll(ROW_SEPARATOR, ' <span class="muted">·</span> ');

/**
 * Replaces markdown links with their link text.
 *
 * @param {string} text - Inline markdown
 * @returns {string} Text without link syntax
 */
const stripLinks = (text) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

/**
 * Builds schema.org Person data from the front matter and any profile links in the body.
 * A role written as "Title at [Company](url)" becomes jobTitle plus worksFor.
 *
 * @param {Object<string, string>} meta - Front matter fields
 * @param {string} body - Markdown after the front matter
 * @returns {Object} JSON-LD object
 */
const buildPersonSchema = (meta, body) => {
  const role = meta.role.match(/^(.*) at \[([^\]]+)\]\(([^)]+)\)$/);
  const links = [...body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((match) => match[1]);
  const sameAs = links.filter((link) => PROFILE_HOSTS.includes(new URL(link).hostname.replace(/^www\./, "")));

  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: meta.title,
    url: meta.url,
    description: meta.description,
    jobTitle: role ? role[1] : stripLinks(meta.role),
    ...(role && { worksFor: { "@type": "Organization", name: role[2], url: role[3] } }),
    ...(meta.school && { alumniOf: { "@type": "CollegeOrUniversity", name: meta.school } }),
    homeLocation: { "@type": "Place", name: meta.location },
    sameAs: [...new Set(sameAs)],
  };
};

/**
 * Splits the `key: value` block between the leading `---` lines from the markdown body.
 *
 * @param {string} source - Full contents of a markdown file
 * @param {string} name - File name, used in the error message
 * @param {string[]} [required=REQUIRED_FIELDS] - Fields that must be present
 * @returns {{meta: Object<string, string>, body: string}} Front matter fields and the remaining markdown
 * @throws {Error} When a required field is missing
 */
const parseFrontMatter = (source, name, required = REQUIRED_FIELDS) => {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const lines = match ? match[1].split(/\r?\n/).filter((line) => line.includes(":")) : [];
  const meta = Object.fromEntries(
    lines.map((line) => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }),
  );

  const missing = required.filter((field) => !meta[field]);
  if (missing.length) throw new Error(`${name} is missing: ${missing.join(", ")}`);

  return { meta, body: match ? source.slice(match[0].length) : source };
};

/**
 * Renders a markdown list as two-column rows, split on " · " in each item.
 * Lists whose labels are all short get a compact class so they keep two columns on phones.
 *
 * @param {Object} token - marked list token
 * @returns {string} HTML for the list
 */
const renderRows = (token) => {
  const labels = token.items.map((item) => item.text.split(ROW_SEPARATOR)[0].replace(/[*_]/g, ""));
  const compact = labels.every((label) => label.length <= SHORT_LABEL_LENGTH);
  const items = token.items.map((item) => {
    const [label, ...rest] = item.text.split(ROW_SEPARATOR);
    if (!rest.length) return `<li><span class="full">${renderInline(label)}</span></li>`;
    return `<li><span class="muted">${renderInline(label)}</span><span>${renderInline(rest.join(ROW_SEPARATOR))}</span></li>`;
  });
  return `<ul class="rows${compact ? " compact" : ""}">${items.join("")}</ul>`;
};

/**
 * Groups markdown tokens into sections, starting a new one at every `##` heading.
 *
 * @param {Object[]} tokens - Tokens from marked.lexer
 * @returns {{heading: string|null, tokens: Object[]}[]} Sections in page order; the first has no heading
 */
const groupSections = (tokens) => {
  const sections = [{ heading: null, tokens: [] }];
  for (const token of tokens) {
    if (token.type === "heading" && token.depth === 2) sections.push({ heading: token.text, tokens: [] });
    else sections.at(-1).tokens.push(token);
  }
  return sections.filter((section) => section.heading || section.tokens.some((t) => t.type !== "space"));
};

/**
 * Renders one section. Under a heading, paragraphs after the first are dimmed unless dimming is turned off.
 *
 * @param {{heading: string|null, tokens: Object[]}} section - Section from groupSections
 * @param {Object} [options]
 * @param {boolean} [options.dim=true] - Whether to dim paragraphs after the first under a heading
 * @returns {string} HTML for the section
 */
const renderSection = ({ heading, tokens }, { dim = true } = {}) => {
  let paragraphs = 0;
  const body = tokens
    .map((token) => {
      if (token.type === "space") return "";
      if (token.type === "list") return renderRows(token);
      if (token.type === "heading" && token.depth === 3) return `<h3>${renderInline(token.text)}</h3>`;
      if (token.type === "paragraph") {
        const muted = dim && heading && paragraphs++ > 0;
        return `<p${muted ? ' class="muted"' : ""}>${renderInline(token.text)}</p>`;
      }
      return marked.parser([token]);
    })
    .join("\n");

  if (!heading) return `<section class="reveal prose">\n${body}\n</section>`;
  return `<section class="reveal">\n<h2>${renderInline(heading)}</h2>\n${body}\n</section>`;
};

/**
 * Builds the script tag that loads PostHog on the live domain, or nothing when no project key is set.
 *
 * @param {Object<string, string>} meta - Front matter of content.md
 * @param {string} [meta.posthog_key] - PostHog project API key
 * @param {string} [meta.posthog_host] - PostHog API host, defaults to the US cloud
 * @param {string} url - Site URL with a trailing slash
 * @returns {string} Script tag HTML, or an empty string
 */
const renderAnalytics = (meta, url) => {
  if (!meta.posthog_key) return "";
  const attributes = {
    "data-key": meta.posthog_key,
    "data-host": meta.posthog_host || DEFAULT_POSTHOG_HOST,
    "data-domain": new URL(url).hostname,
  };
  const data = Object.entries(attributes)
    .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
    .join(" ");
  return `<script src="analytics.js" ${data} defer></script>`;
};

/**
 * Renders resume.md into the resume template, with every paragraph at full strength.
 *
 * @param {string} source - Contents of resume.md
 * @param {string} template - Contents of templates/resume.html
 * @param {Object} site - Values shared with the home page
 * @param {string} site.url - Site URL with a trailing slash
 * @param {string} site.analytics - Analytics script tag, or an empty string
 * @returns {string} Resume page HTML
 * @throws {Error} When resume.md is missing a required front matter field
 */
const renderResume = (source, template, { url, analytics }) => {
  const { meta, body } = parseFrontMatter(source, "resume.md", RESUME_FIELDS);
  const values = {
    url: escapeHtml(url),
    analytics,
    title: escapeHtml(meta.title),
    description: escapeHtml(meta.description),
    headline: renderInline(meta.headline),
    content: groupSections(marked.lexer(body))
      .map((section) => renderSection(section, { dim: false }))
      .join("\n\n"),
  };
  return template.replace(/{{(\w+)}}/g, (_, key) => values[key] ?? "");
};

/**
 * Builds dist/ from content.md, resume.md, templates/ and static/, including llms.txt, robots.txt and sitemap.xml.
 *
 * @returns {Promise<void>}
 * @throws {Error} When content.md is missing a required front matter field
 */
const build = async () => {
  const [source, template, resumeSource, resumeTemplate] = await Promise.all([
    readFile(join(ROOT, "content.md"), "utf8"),
    readFile(join(ROOT, "templates/index.html"), "utf8"),
    readFile(join(ROOT, "resume.md"), "utf8"),
    readFile(join(ROOT, "templates/resume.html"), "utf8"),
  ]);
  const { meta, body } = parseFrontMatter(source, "content.md");
  const url = meta.url.replace(/\/?$/, "/");
  const schema = JSON.stringify(buildPersonSchema({ ...meta, url }, body), null, 2).replace(/</g, "\\u003c");
  const analytics = renderAnalytics(meta, url);
  const values = {
    url: escapeHtml(url),
    schema,
    analytics,
    title: escapeHtml(meta.title),
    description: escapeHtml(meta.description),
    location: escapeHtml(meta.location),
    role: renderInline(meta.role),
    roleText: escapeHtml(stripLinks(meta.role)),
    content: groupSections(marked.lexer(body)).map(renderSection).join("\n\n"),
  };

  await cp(join(ROOT, "static"), OUT, { recursive: true });
  const llms = `# ${meta.title}\n\n> ${meta.description}\n\n${stripLinks(meta.role)}. Based in ${meta.location}. ${url}\n\n${body.trim()}\n`;
  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${url}sitemap.xml\n`;
  const today = new Date().toISOString().slice(0, 10);
  const pages = [url, `${url}resume.html`].map((loc) => `  <url><loc>${loc}</loc><lastmod>${today}</lastmod></url>`);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join("\n")}\n</urlset>\n`;

  await Promise.all([
    writeFile(join(OUT, "index.html"), template.replace(/{{(\w+)}}/g, (_, key) => values[key] ?? "")),
    writeFile(join(OUT, "resume.html"), renderResume(resumeSource, resumeTemplate, { url, analytics })),
    writeFile(join(OUT, "llms.txt"), llms),
    writeFile(join(OUT, "robots.txt"), robots),
    writeFile(join(OUT, "sitemap.xml"), sitemap),
  ]);
};

/**
 * Serves dist/ on localhost, rebuilding before every generated file is served so edits show on refresh.
 *
 * @returns {void}
 */
const serve = () => {
  createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = normalize(join(OUT, pathname.endsWith("/") ? `${pathname}index.html` : pathname));
    if (!file.startsWith(OUT)) return res.writeHead(403).end();

    try {
      if (GENERATED_FILES.has(basename(file))) await build();
      const data = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME_TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(data);
    } catch (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain" });
      res.end(error.message);
    }
  }).listen(PORT, () => console.log(`http://localhost:${PORT}`));
};

await build();
if (process.argv.includes("--serve")) serve();
