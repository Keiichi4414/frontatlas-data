---
name: front-atlas
description: Help the user improve or build a website with front-end references that are alive today, from the FRONT ATLAS list (checked daily). Use when the user wants to improve, redesign or build a site or a page and is unsure about the direction, look and feel, which sections to add or where to find references: it drafts three rough directions from one phrase, with the materials for each ("I want to fix my site", "make it look more professional", "what should the top page have", "find good examples for a restaurant site", "use frontatlas"). Also when they look for a UI component library, a React/Vue/Svelte/Tailwind library, a carousel, animation or 3D library, a site gallery, fonts, colors, icons, or an AI skill, Claude Code plugin or MCP server for front-end work, and want options with license and install command. Also to check a project's package.json for dependencies that died, were archived or changed license, with live alternatives.
---

# FRONT ATLAS

FRONT ATLAS (https://frontatlas.com/) lists thousands of front-end references. Every link is opened once a day and only links that opened are listed. Each entry has a name, URL, a short description written by FRONT ATLAS (`what` in Japanese, `what_en` in English), tags, the project's license as recorded, and an install command when there is one.

## How to draft (the user wants to improve or build a site)

1. If the `draft_design` MCP tool is available, call it with `phrase` set to what the user said, in their own words (and `project_path` set to the site project folder if you are in one). Otherwise run:
   `node "<skill base directory>/../../draft.mjs" "<phrase>" [<project folder>]`
   No AI is called and nothing is sent. It writes `index.html`, `recipe.json` and `prompt.md` to `.frontatlas/draft/` and returns the paths.
2. Open `index.html` in a browser for the user first. It is a wireframe of three options that differ in layout, not in color: A is the literal reading of the phrase, B is another reading, C is a direction common in that industry. The page has an A/B/C switch, a phone-width switch and a materials panel. Say that every sentence in it is a placeholder (marked 仮).
3. Rebuild the three options for real in the user's stack, following `prompt.md` and using the same `recipe.json` (direction, section order, fonts, components, references). Do not swap in components, fonts or references that are not in the recipe; if you need another one, search with `find_frontend_resources` and add it to the recipe.
4. Ask one line in the conversation, for example "B. More whitespace." Do not ask a list of questions.
5. Refine the chosen option only. Then save the recipe of the chosen option next to the page (`.frontatlas/recipe.json`) so the next change starts from it.
6. In `recipe.json`, each section's `parts` lists components to put into the page and `mechanism_only` lists entries looked at only for how they work. Keep the two apart: never copy code, images or text from a `mechanism_only` entry or from a reference site. For a reference with `start_here`, give that URL first.
7. If `unmatched_words` is not empty, those words did not map to FRONT ATLAS tags: say so, and use them yourself when you rebuild.

While drafting:

- Do not invent copy or facts: no shop name, numbers, track record, prices, reviews or awards. Keep placeholders marked until the user gives the real words.
- Do not add photos on your own. Keep the labelled placeholders until the user gives photos, or asks for stock or generated ones.
- Keep the license notice of every component you install, with the license as recorded in the recipe. `not recorded` stays `not recorded`.

## How to search

1. If the `find_frontend_resources` MCP tool is available, call it. Otherwise run:
   `node "<skill base directory>/../../find.mjs" <words> [--kind K] [--tech T] [--use U] [--ai A] [--permissive] [--limit N]`
   It downloads https://frontatlas.com/data/items.json and prints JSON. It needs Node 18 or later and network access.
2. Pick filters from what the user said:
   - `--kind`: gallery, ui-components, library, github-repo, motion, 3d, ai-skill, plugin, mcp, ai-service, cli, color, font, asset, generator, trend-source, newsletter, media
   - `--tech`: react, vue, svelte, tailwind, html-css, shadcn, solid, astro, web-components
   - `--ai`: claude, chatgpt, gemini, cursor, copilot, grok, agent-skills
   - `--permissive`: only entries whose recorded license is MIT, Apache-2.0, BSD, ISC, CC0, Zlib or Unlicense (MPL-2.0 and GPL are not included)
   - Words are matched in English and Japanese. If nothing comes back, drop a filter or use a broader word before saying there is none.
3. Answer with 3 to 5 options. For each: name with its URL, one line on what it is (use `what` for a Japanese-speaking user and `what_en` otherwise; translate only when `what_en` is missing or the user speaks another language), license, and the install command if there is one.

## How to check a project's dependencies

1. If the `check_project` MCP tool is available, call it with the absolute path to the project's `package.json` (or its folder). Otherwise run:
   `node "<skill base directory>/../../check.mjs" <path to package.json>`
   It reads the file locally and downloads only https://frontatlas.com/data/items.json and https://frontatlas.com/data/watch.json. No dependency name leaves the machine and no AI is called. If `node_modules` is installed, it also reads each dependency's `repository` field there, which lets it match more entries.
2. Report the three lists, using the `fact` sentence of each row as it is:
   - `dead`: the URL FRONT ATLAS listed for that dependency stopped opening on the daily check. Say exactly that. Do not say the package was deleted or unpublished.
   - `archived`: the GitHub repository is archived.
   - `license_changed`: the recorded license name changed in the last 90 days (`from`, `to`).
3. For each row, offer its `alternatives`: name with URL, what it is, license as recorded, and `install`. `tech_fit` (`match`, `unknown`, `different`) compares tags with the project's stack; `license_fit` (`same`, `permissive`, `other`, `not recorded`) compares license names. They are candidates that opened today, not drop-in replacements.
4. `listed` means FRONT ATLAS lists the dependency and its URL opened on the last check. `not_listed` means FRONT ATLAS has no entry and therefore no judgement. Most general-purpose packages are not listed. Never describe `not_listed` dependencies as fine, alive or healthy, and never sum the result up as "no problems" when dependencies are in `not_listed`: say how many were not covered.
5. If the tool returns an error (network failure, unreadable or invalid `package.json`), say that nothing was checked. Do not report a clean result.
6. For CI, add `--strict` to the command: it exits with code 2 when `dead`, `archived` or `license_changed` has a row (1 means nothing could be checked, 0 otherwise). Without `--strict` a finding never fails the command.

## Rules

- Say the list was checked on the date in `note`, and that the license is the project's own as FRONT ATLAS recorded it. The user should confirm the license on the project's site before shipping. Do not call anything "safe for commercial use".
- `license: not recorded` means FRONT ATLAS did not record one. Say so; do not guess.
- If an entry has `pr`, show the label "PR" next to it.
- Link the FRONT ATLAS page (`frontatlas_page`) once, for the full list with filters.
- The data is CC BY 4.0. When you reuse it beyond answering, credit "FRONT ATLAS" with a link to https://frontatlas.com/.
