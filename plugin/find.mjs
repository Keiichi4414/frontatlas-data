#!/usr/bin/env node
// Search the FRONT ATLAS list (https://frontatlas.com/data/items.json). No dependencies, no server: it only reads the public JSON.
// CLI: node find.mjs "carousel" --tech react --permissive --limit 5
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import assert from 'node:assert/strict';

export const DATA_URL = 'https://frontatlas.com/data/items.json';
// Permissive open-source licenses as written in the data. MPL-2.0 is file-level copyleft, so it is not here. Not legal advice: the user checks the project's own license.
export const PERMISSIVE = new Set(['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0', 'Zlib', 'Unlicense', 'MIT OR Apache-2.0']);

// URL ごとに1時間だけ覚える（items.json と watch.json の2つを読むため）。失敗は必ず投げる。黙って空を返さない
const cache = new Map();
export async function load(url = DATA_URL) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 3600_000) return hit.data;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'front-atlas-find/0.4.0 (+https://github.com/Keiichi4414/frontatlas-data)' } });
  } catch (e) {
    throw new Error(`FRONT ATLAS data: could not fetch ${url} (${e.cause?.code ?? e.name}). Nothing was checked.`);
  }
  if (!res.ok) throw new Error(`FRONT ATLAS data: HTTP ${res.status} for ${url}. Nothing was checked.`);
  let data;
  try { data = await res.json(); } catch { throw new Error(`FRONT ATLAS data: ${url} did not return JSON. Nothing was checked.`); }
  cache.set(url, { at: Date.now(), data });
  return data;
}

const norm = (s) => String(s ?? '').toLowerCase();
const has = (list, v) => !v || (list ?? []).some((x) => norm(x) === norm(v) || norm(x).includes(norm(v)));

export function search(data, { query = '', kind, use, tech, ai, permissive = false, limit = 10 } = {}) {
  const words = norm(query).split(/[\s,、]+/).filter(Boolean);
  return data.items
    .filter((it) => has(it.kind, kind) && has(it.use, use) && has(it.tech, tech) && (has(it.ai, ai) || has(it.works_with, ai)))
    .filter((it) => !permissive || PERMISSIVE.has(it.license))
    .map((it) => {
      const name = norm([it.name, it.name_en].join(' ')), text = norm([it.what, it.what_en, it.note, it.note_en, it.install, ...it.kind, ...it.use, ...it.tech, ...it.ai, ...it.works_with].join(' '));
      const score = words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0);
      return { it, score };
    })
    .filter((x) => !words.length || x.score > 0)
    .sort((a, b) => b.score - a.score || a.it.name.localeCompare(b.it.name))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ it }) => ({
      name: it.name, ...(it.name_en ? { name_en: it.name_en } : {}), url: it.url, frontatlas_page: it.page, what: it.what, ...(it.what_en ? { what_en: it.what_en } : {}), kind: it.kind, tech: it.tech,
      license: it.license || 'not recorded', install: it.install || '', cost: it.cost || '', ...(it.cost_en ? { cost_en: it.cost_en } : {}), checked_at: it.checked_at,
      ...(it.pr ? { pr: 'PR (affiliate or paid link)' } : {}),
    }));
}

export const credit = (data) => `Source: FRONT ATLAS (${data.url}), CC BY 4.0. Every item was opened on ${data.checked_on}. ${data.translations?.includes('en') ? 'Descriptions (what) are in Japanese; what_en is the English version.' : 'Descriptions are in Japanese.'}`;

// self-check
const sample = { url: 'u', checked_on: 'd', items: [
  { name: 'Swiper', url: 'a', page: 'p', what: 'carousel', note: '', kind: ['library'], use: [], tech: ['react'], ai: [], works_with: [], license: 'MIT', install: 'npm i swiper', pr: false },
  { name: 'X', url: 'b', page: 'q', what: 'carousel', note: '', kind: ['library'], use: [], tech: ['vue'], ai: [], works_with: [], license: 'GPL-3.0', install: '', pr: false },
  { name: 'Y', url: 'c', page: 'r', what: 'スライダー', what_en: 'A slider.', note: '', kind: ['library'], use: [], tech: [], ai: [], works_with: [], license: 'MIT', install: '', pr: false },
] };
assert.equal(search(sample, { query: 'slider' })[0].what_en, 'A slider.'); // 英語の欄だけで当たり、そのまま返る
assert.ok(!('what_en' in search(sample, { query: 'swiper' })[0])); // 英語の欄が無い件では欄を出さない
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
