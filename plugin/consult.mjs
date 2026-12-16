// FRONT ATLAS: 叩き3案（draft.mjs）の下ごしらえ。手元のサイトを読む readProject と、札で件を選ぶ pickOptions だけを持つ。
// 問いの木と窓への表示は D-148 で捨てた。AI もサーバーも呼ばない。手元のファイルはどこへも送らない
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { toTags } from './find.mjs';

const ORDER = ['industry', 'use', 'mood'];
const DROP = ['mood', 'industry', 'use']; // 0件のとき外す順
// 役割（見本・部品・スキル）。札は役割で偏る（業種・印象は見本、場面は部品）
const ROLE = [
  ['gallery', ['gallery']],
  ['parts', ['ui-components', 'library', 'motion', '3d', 'github-repo', 'color', 'font', 'asset', 'generator']],
  ['skill', ['ai-skill', 'plugin', 'mcp', 'cli']],
];
const PER_ROLE = 2;

export const label = (data, axis, tag) => data.vocab?.[axis]?.tags?.[tag] ?? null;

// 手元のプロジェクトを読む。見出し・id・class の言葉を use の言い方で照らし、店名・色・書体も拾う。中身はどこへも送らない
// shortcut: 先頭から40ファイルまで。大きなプロジェクトで節を取りこぼしたら、ページの種類で絞る
export function readProject(data, dir) {
  const files = [], css = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (files.length >= 40 || n.startsWith('.') || ['node_modules', 'dist', 'build', 'out', 'vendor'].includes(n)) continue;
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.size >= 500_000) continue;
      else if (['.html', '.astro', '.jsx', '.tsx', '.vue', '.svelte'].includes(extname(n))) files.push(p);
      else if (extname(n) === '.css' && css.length < 10) css.push(p);
    }
  };
  walk(dir);
  // index.* を先に（店名はトップページから取る）
  files.sort((x, y) => /^index\./.test(basename(y)) - /^index\./.test(basename(x)));
  const src = files.map((f) => readFileSync(f, 'utf8'));
  const words = src.map((s) => {
    const heads = [...s.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ' '));
    const attrs = [...s.matchAll(/\b(?:id|class|className)=["']([^"']+)["']/g)].map((m) => m[1].replace(/[-_]/g, ' '));
    return [...heads, ...attrs].join(' ');
  }).join(' ');
  const found = toTags(data, words, true).tags.filter((t) => t.startsWith('use:')).map((t) => t.slice(4));
  // 店名: <title> の区切りの前。式（{title} など）が入っていたら使わない
  const name = src.map((s) => s.match(/<title>([^<{]+)<\/title>/i)?.[1]).find(Boolean)?.split(/[|｜–—:：]| - /)[0].trim().slice(0, 40);
  // 色: 灰色でない6桁の色を多い順に。書体: font-family の先頭を多い順に
  const style = [...css.map((f) => readFileSync(f, 'utf8')), ...src].join('\n');
  const tally = (list) => { const n = {}; for (const k of list) n[k] = (n[k] ?? 0) + 1; return Object.keys(n).sort((x, y) => n[y] - n[x]); };
  const vivid = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); return Math.max(...c) - Math.min(...c) > 60; };
  const colors = tally([...style.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toUpperCase()).filter(vivid)).slice(0, 3);
  const fonts = tally([...style.matchAll(/font-family:\s*["']?([^,;"'}]+)/gi)].map((m) => m[1].trim()).filter((f) => !/^(var\(|inherit|system-ui|sans-serif|serif|monospace|-apple-system)/.test(f))).slice(0, 3);
  return { files_read: files.length, sections_found: [...new Set(found)], ...(name ? { name } : {}), colors, fonts };
}

// 深いリンク: 当たった札で絞った入口のページ（D-147）。トップより先にこちらを開いてもらう。生きている物だけが items.json に出る
export const startHere = (data, it, hit) => (it.deeplinks || []).filter((d) => { const [a, t] = d.tag.split(':'); return (hit[a] || []).includes(t); })
  .map((d) => { const [a, t] = d.tag.split(':'); const l = label(data, a, t); return { tag: d.tag, label: l.label, label_en: l.label_en, url: d.url }; });

// 件を選ぶ: 札で絞り、0件なら外す札をなるべく少なくして引き直す（1つなら 印象 → 業種 → 場面 の順）。外した札は dropped で必ず返す
// chosen は { industry, use, mood, kind, tech } の札の配列。seen の件は出さない（3案で見本を重ねないために使う）
const DROP_SETS = [[], ...DROP.map((a) => [a]), ['mood', 'industry'], ['mood', 'use'], ['industry', 'use'], DROP];
export function pickOptions(data, chosen, words = [], seen = []) {
  chosen = { industry: [], use: [], mood: [], kind: [], tech: [], ...chosen };
  const match = (it, off) => ORDER.every((a) => off.includes(a) || !chosen[a].length || chosen[a].some((t) => (it[a] || []).includes(t)))
    && (!chosen.kind.length || chosen.kind.some((t) => it.kind.includes(t))) && (!chosen.tech.length || chosen.tech.some((t) => it.tech.includes(t)));
  const options = [], dropped = {};
  // 役割ごとに絞る。まとめて絞ると毎回全部外れる
  for (const role of ROLE) {
    const mine = data.items.filter((it) => it.kind.some((k) => role[1].includes(k)) && !seen.includes(it.id));
    let pool = [], off = [];
    for (off of DROP_SETS.filter((s) => s.every((a) => chosen[a].length))) {
      pool = mine.filter((it) => match(it, off));
      if (pool.length) break;
    }
    if (!pool.length) continue; // その役割に当たる件が無い
    // 外した札は、言い方が説明文にある件を先に並べる（札付けが済むまでの弱い当たり）
    const loose = [...new Set([...words, ...off.flatMap((a) => chosen[a].flatMap((t) => { const l = label(data, a, t); return l ? [l.label, ...(l.synonyms ?? [])] : []; }))])]
      .map((w) => w.toLowerCase()).filter((w) => w.length > 1);
    const textHits = (it) => { const s = [it.name, it.what, it.what_en].join(' ').toLowerCase(); return loose.filter((w) => s.includes(w)); };
    const ranked = pool
      .map((it) => { const hit = Object.fromEntries(ORDER.map((a) => [a, chosen[a].filter((t) => (it[a] || []).includes(t))])); return { it, hit, n: ORDER.reduce((s, a) => s + hit[a].length, 0), text: textHits(it), deep: startHere(data, it, hit) }; })
      .sort((x, y) => y.n - x.n || y.deep.length - x.deep.length || y.text.length - x.text.length || (y.it.github_stars ?? 0) - (x.it.github_stars ?? 0) || x.it.name.localeCompare(y.it.name)) // 同点は星の数（名前順だと毎回同じ件が出た）
      // 札にも説明にも何も当たらない件は出さない（模擬の回で、名前順の無関係な部品が並んだ）
      .filter((r) => r.n || r.text.length)
      .slice(0, PER_ROLE);
    if (!ranked.length) continue;
    if (off.length) dropped[role[0]] = off;
    for (const { it, hit, deep } of ranked) {
      options.push({ id: it.id, label: it.name, role: role[0], hit, url: it.url, ...(deep.length ? { start_here: deep } : {}), license: it.license || 'not recorded', install: it.install || '', ...(it.pr ? { pr: 'PR (affiliate or paid link)' } : {}) });
    }
  }
  return { options, dropped };
}

// self-check
{
  const T = (label, label_en, synonyms = []) => ({ label, label_en, synonyms });
  const it = (id, kind, tags = {}) => ({ id, name: id, url: `https://${id}`, what: id, kind, use: [], tech: [], industry: [], mood: [], ...tags });
  const d = { vocab: {
    industry: { tags: { home: T('住まい', 'Home', ['塗装店']), food: T('飲食', 'Food') } },
    use: { tags: { 'before-after': T('前後の比較', 'Before/after', ['施工前']), works: T('事例', 'Works', ['施工事例']) } },
    mood: { tags: { bright: T('明るい', 'Bright') } },
  }, items: [
    it('sankou', ['gallery'], { industry: ['home'], deeplinks: [{ tag: 'industry:home', url: 'https://sankou/home' }, { tag: 'industry:food', url: 'https://sankou/food' }] }),
    it('cocoen', ['library'], { use: ['before-after'] }),
    it('beer', ['library'], { use: ['before-after'], mood: ['bright'], github_stars: 9 }),
    it('skill', ['ai-skill']),
  ] };
  // 役割ごとに外す: 見本は業種の札の付いたギャラリー、部品は前後の比較の札の付いた件
  const c = { industry: ['home'], use: ['before-after'], mood: ['bright'] };
  const r = pickOptions(d, c);
  assert.deepEqual(r.dropped, { gallery: ['mood', 'use'], parts: ['industry'] });
  assert.ok(!r.options.some((o) => o.role === 'skill')); // 何も当たらない AI の道具は出さない
  const g = r.options.find((o) => o.role === 'gallery'), pt = r.options.find((o) => o.role === 'parts');
  assert.deepEqual(g.start_here.map((x) => x.url), ['https://sankou/home']); // 当たった札の入口だけ
  assert.equal(pt.id, 'beer');
  assert.equal(pt.start_here, undefined);
  assert.ok(!pickOptions(d, c, [], ['beer']).options.some((o) => o.id === 'beer')); // seen の件は出ない
  // 札の付いた件が無いと場面を外し、外した札の言い方が説明文にある件だけを出す
  const e = { ...d, items: [it('aaa', ['library']), it('zzz', ['library'], { what: '前後の比較ができるスライダー' })] };
  const x = pickOptions(e, { use: ['before-after'] });
  assert.deepEqual(x.dropped, { parts: ['use'] });
  assert.deepEqual(x.options.map((o) => o.id), ['zzz']);
}
