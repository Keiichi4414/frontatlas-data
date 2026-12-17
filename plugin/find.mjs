#!/usr/bin/env node
// Search the FRONT ATLAS list (https://frontatlas.com/data/items.json). No dependencies, no server: it only reads the public JSON.
// CLI: node find.mjs "carousel" --tech react --permissive --limit 5
export const VERSION = '0.8.0'; // package.json・plugin.json・server.json と同じ値。取得の名乗り（数えるため）にも使う
import { fileURLToPath } from 'node:url';
import { realpathSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// FRONTATLAS_DATA: データの場所を変える口（URL か手元のファイル）。試しは手元の items.json で行う
export const DATA_URL = process.env.FRONTATLAS_DATA || 'https://frontatlas.com/data/items.json';
// Permissive open-source licenses as written in the data. MPL-2.0 is file-level copyleft, so it is not here. Not legal advice: the user checks the project's own license.
export const PERMISSIVE = new Set(['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0', 'Zlib', 'Unlicense', 'MIT OR Apache-2.0']);

// URL ごとに1時間だけ覚える（items.json と watch.json の2つを読むため）。失敗は必ず投げる。黙って空を返さない
const cache = new Map();
export async function load(url = DATA_URL) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 3600_000) return hit.data;
  if (!/^https?:/.test(url)) { // 手元のファイル
    let local;
    try { local = JSON.parse(readFileSync(url, 'utf8')); } catch (e) { throw new Error(`FRONT ATLAS data: could not read ${url} (${e.code ?? e.name}). Nothing was checked.`); }
    cache.set(url, { at: Date.now(), data: local });
    return local;
  }
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': `frontatlas/${VERSION} (+https://github.com/Keiichi4414/frontatlas-data)` } });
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
export const AXES = ['kind', 'use', 'tech', 'industry', 'mood'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 問いの言い方を札に置き換える（items.json の vocab。長い言い方から）。サイトの検索窓と同じ考え（D-102）。
// 件が1つも無い札の言い方は使わない（言葉を吸い込んで、本文の一致に使われなくなるため）。
// vocab が無い古いデータでは何も置き換えない。all は相談の答えを読むとき（件の無い札も、答えとしては受ける）
export function toTags(data, query, all = false) {
  const used = new Set(data.items.flatMap((it) => AXES.flatMap((a) => (it[a] || []).map((t) => `${a}:${t}`))));
  const syns = Object.entries(data.vocab ?? {}).filter(([a]) => AXES.includes(a))
    .flatMap(([a, v]) => Object.entries(v.tags ?? {}).filter(([t]) => all || used.has(`${a}:${t}`))
      .flatMap(([t, x]) => [x.label, x.label_en, ...(x.synonyms ?? [])].filter(Boolean).map((w) => [norm(w), `${a}:${t}`])))
    .sort((p, q) => q[0].length - p[0].length);
  let rest = norm(query);
  const tags = new Set();
  for (const [w, tag] of syns) {
    // 英字の言い方は単語の区切りで当てる（"ai" が "tailwind" に当たらないように）
    const at = /^[\x00-\x7f]+$/.test(w) ? rest.search(new RegExp(`(?<![a-z0-9])${esc(w)}(?![a-z0-9])`)) : rest.indexOf(w);
    if (at < 0) continue;
    tags.add(tag);
    rest = rest.slice(0, at) + ' ' + rest.slice(at + w.length);
  }
  // 印象の割れる言い方（プロっぽい など）は札にせず、2つの方向を返す。選ぶのは人
  const split = Object.entries(data.vocab?.mood?.ambiguous ?? {}).filter(([w]) => norm(query).includes(norm(w))).map(([word, to]) => ({ word, choose_one: to }));
  return { tags: [...tags], rest, split };
}

export function search(data, { query = '', kind, use, tech, ai, industry, mood, permissive = false, limit = 10 } = {}) {
  const { tags, rest } = toTags(data, query);
  const words = rest.split(/[\s,、]+/).filter(Boolean);
  return data.items
    .filter((it) => has(it.kind, kind) && has(it.use, use) && has(it.tech, tech) && has(it.industry, industry) && has(it.mood, mood) && (has(it.ai, ai) || has(it.works_with, ai)))
    .filter((it) => !permissive || PERMISSIVE.has(it.license))
    .map((it) => {
      const name = norm([it.name, it.name_en].join(' ')), text = norm([it.what, it.what_en, it.note, it.note_en, it.install, ...it.kind, ...it.use, ...it.tech, ...it.ai, ...it.works_with].join(' '));
      // 札の当たりは1つ2点（名前の当たり3点より下。名前で探す人を先に）
      const score = words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0)
        + tags.filter((t) => { const [a, v] = t.split(':'); return (it[a] || []).includes(v); }).length * 2;
      return { it, score };
    })
    .filter((x) => !(words.length || tags.length) || x.score > 0)
    .sort((a, b) => b.score - a.score || a.it.name.localeCompare(b.it.name))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ it }) => ({
      id: it.id, name: it.name, ...(it.name_en ? { name_en: it.name_en } : {}), url: it.url, frontatlas_page: it.page, what: it.what, ...(it.what_en ? { what_en: it.what_en } : {}), kind: it.kind, tech: it.tech,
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
{ // 同義語で札に置き換える。件の無い札の言い方は吸い込まない。割れる言い方は方向を返す
  const v = { ...sample, vocab: { kind: { tags: { library: { label: 'ライブラリ', synonyms: ['ライブラリ'] } } }, use: { tags: { faq: { label: 'FAQ', synonyms: ['よくある質問'] } } },
    mood: { ambiguous: { プロっぽい: ['trust', 'minimal'] }, tags: {} } } };
  const r = toTags(v, 'ライブラリ よくある質問 プロっぽい');
  assert.deepEqual(r.tags, ['kind:library']);
  assert.ok(r.rest.includes('よくある質問'));
  assert.deepEqual(r.split, [{ word: 'プロっぽい', choose_one: ['trust', 'minimal'] }]);
  assert.equal(search(v, { query: 'ライブラリ' }).length, 3); // 札だけの問いでも当たる
  assert.equal(toTags(sample, 'ライブラリ').tags.length, 0); // vocab の無い古いデータ
}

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
  const { tags, split } = toTags(data, opt.query);
  console.log(JSON.stringify({ understood_as: tags, ...(split.length ? { ask_user_to_choose: split } : {}), results: search(data, opt), note: credit(data) }, null, 1));
}
