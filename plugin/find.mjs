#!/usr/bin/env node
// Search the FRONT ATLAS list (https://frontatlas.com/data/items.json). No dependencies, no server: it only reads the public JSON.
// CLI: node find.mjs "carousel" --tech react --permissive --limit 5
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import assert from 'node:assert/strict';

export const DATA_URL = 'https://frontatlas.com/data/items.json';
// Permissive open-source licenses as written in the data. MPL-2.0 is file-level copyleft, so it is not here. Not legal advice: the user checks the project's own license.
const PERMISSIVE = new Set(['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0', 'Zlib', 'Unlicense', 'MIT OR Apache-2.0']);

let cache = null;
export async function load(url = DATA_URL) {
  if (cache && Date.now() - cache.at < 3600_000) return cache.data;
  const res = await fetch(url, { headers: { 'user-agent': 'front-atlas-find/0.1.1 (+https://github.com/Keiichi4414/frontatlas-data)' } });
  if (!res.ok) throw new Error(`FRONT ATLAS data: HTTP ${res.status}`);
  cache = { at: Date.now(), data: await res.json() };
  return cache.data;
}

const norm = (s) => String(s ?? '').toLowerCase();
const has = (list, v) => !v || (list ?? []).some((x) => norm(x) === norm(v) || norm(x).includes(norm(v)));

export function search(data, { query = '', kind, use, tech, ai, permissive = false, limit = 10 } = {}) {
  const words = norm(query).split(/[\s,、]+/).filter(Boolean);
  return data.items
    .filter((it) => has(it.kind, kind) && has(it.use, use) && has(it.tech, tech) && (has(it.ai, ai) || has(it.works_with, ai)))
    .filter((it) => !permissive || PERMISSIVE.has(it.license))
    .map((it) => {
      const name = norm(it.name), text = norm([it.what, it.note, it.install, ...it.kind, ...it.use, ...it.tech, ...it.ai, ...it.works_with].join(' '));
      const score = words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0);
      return { it, score };
    })
    .filter((x) => !words.length || x.score > 0)
    .sort((a, b) => b.score - a.score || a.it.name.localeCompare(b.it.name))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ it }) => ({
      name: it.name, url: it.url, frontatlas_page: it.page, what: it.what, kind: it.kind, tech: it.tech,
      license: it.license || 'not recorded', install: it.install || '', cost: it.cost || '', checked_at: it.checked_at,
      ...(it.pr ? { pr: 'PR (affiliate or paid link)' } : {}),
    }));
}

export const credit = (data) => `Source: FRONT ATLAS (${data.url}), CC BY 4.0. Every item was opened on ${data.checked_on}. Descriptions are in Japanese.`;

// self-check
const sample = { url: 'u', checked_on: 'd', items: [
  { name: 'Swiper', url: 'a', page: 'p', what: 'carousel', note: '', kind: ['library'], use: [], tech: ['react'], ai: [], works_with: [], license: 'MIT', install: 'npm i swiper', pr: false },
  { name: 'X', url: 'b', page: 'q', what: 'carousel', note: '', kind: ['library'], use: [], tech: ['vue'], ai: [], works_with: [], license: 'GPL-3.0', install: '', pr: false },
] };
assert.equal(search(sample, { query: 'carousel' }).length, 2);
assert.equal(search(sample, { query: 'carousel', permissive: true })[0].name, 'Swiper');
assert.equal(search(sample, { query: 'carousel', tech: 'vue' })[0].name, 'X');

// npx runs bin through a symlink, so compare real paths
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const a = process.argv.slice(2), opt = { query: [] };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--permissive') opt.permissive = true;
    else if (a[i].startsWith('--')) opt[a[i].slice(2)] = a[++i];
    else opt.query.push(a[i]);
  }
  opt.query = opt.query.join(' ');
  if (opt.limit) opt.limit = Number(opt.limit);
  const data = await load();
  console.log(JSON.stringify({ results: search(data, opt), note: credit(data) }, null, 1));
}
