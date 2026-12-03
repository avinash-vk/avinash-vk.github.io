# avinash-vk.github.io

All the copy lives in [`content.md`](content.md). Edit it, push to `main`, and the workflow builds the page and publishes it to the `gh-pages` branch. You can edit it from GitHub's web editor too.

How `content.md` turns into the page:

- The block between the `---` lines sets the name, the line under it, the meta description and the footer location.
  `school` and `url` feed the structured data, canonical link, `llms.txt`, `robots.txt` and `sitemap.xml`, which the build writes for you.
- Text before the first `##` heading is the intro.
- Each `##` heading starts a new section.
- Under a heading, the first paragraph is normal text and the paragraphs after it are grey.
- A list item written as `2021 · Joined Pilot` becomes two aligned columns, split on ` · `.

## Preview

```bash
npm install
npm run dev
```

Open http://localhost:4000. The page rebuilds on every refresh, so save `content.md` and reload.

## Layout

- `templates/index.html` is the page shell.
- `static/` holds the stylesheet, favicon and `cursor.js` (the dot field that follows the cursor), copied as-is.
- `build.mjs` writes everything to `dist/`, which is not committed.
- `templates/post.html` is a starting point for the first blog post.
