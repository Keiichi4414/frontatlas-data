#!/usr/bin/env node
// FRONT ATLAS consult: one round of a design consultation. No AI, no server: it reads the public items.json (and, if given, local files of the user's project, which never leave the machine).
// 問いの木は「軸の順番」と「理由の文の型」だけをここに持つ。選択肢の言葉は items.json の vocab から引く（札と木がずれないように）
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toTags, credit, load } from './find.mjs';

const ORDER = ['industry', 'use', 'mood']; // 聞く順
const DROP = ['mood', 'industry', 'use']; // 0件のとき外す順
const QUESTION = {
  industry: { ja: 'どんなお店・会社のサイトですか？', en: 'What kind of business is the site for?' },
  use: { ja: 'どこを作りたい・直したいですか？', en: 'Which part do you want to make or improve?' },
  mood: { ja: 'どんな印象にしたいですか？', en: 'What look and feel do you want?' },
};
const AXIS_NAME = { industry: ['業種', 'industry'], use: ['場面', 'part'], mood: ['印象', 'look'] };
// 選択肢の役割（見本・部品・スキル）。窓で3種類を並べると、手で演じた回で即答だった
const ROLE = [
  ['gallery', ['gallery'], '見本', 'reference'],
  ['parts', ['ui-components', 'library', 'motion', '3d', 'github-repo', 'color', 'font', 'asset', 'generator'], '部品', 'building block'],
  ['skill', ['ai-skill', 'plugin', 'mcp', 'cli'], 'AI の道具', 'AI tool'],
];
const DEFAULT_USE = ['site-whole', 'hero', 'landing'];
const SHOW = 3; // 窓の4択のうち3つ。4つ目は「その他」（自由な文）
const PER_ROLE = 2;

const label = (data, axis, tag) => data.vocab?.[axis]?.tags?.[tag] ?? null;

// 手元のプロジェクトの節を読む。見出し・id・class の言葉を use の言い方で照らす。中身はどこへも送らない
// shortcut: 先頭から40ファイルまで。大きなプロジェクトで節を取りこぼしたら、ページの種類で絞る
export function readProject(data, dir) {
  const files = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (files.length >= 40 || n.startsWith('.') || ['node_modules', 'dist', 'build', 'out', 'vendor'].includes(n)) continue;
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (['.html', '.astro', '.jsx', '.tsx', '.vue', '.svelte'].includes(extname(n)) && st.size < 500_000) files.push(p);
    }
  };
  walk(dir);
  const words = files.map((f) => {
    const s = readFileSync(f, 'utf8');
    const heads = [...s.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ' '));
    const attrs = [...s.matchAll(/\b(?:id|class|className)=["']([^"']+)["']/g)].map((m) => m[1].replace(/[-_]/g, ' '));
    return [...heads, ...attrs].join(' ');
  }).join(' ');
  const found = toTags(data, words, true).tags.filter((t) => t.startsWith('use:')).map((t) => t.slice(4));
  return { files_read: files.length, sections_found: [...new Set(found)] };
}

// 答えを札に直す。value は札の名前、free_text は言い方の辞書で置き換え、当たらない言葉は unmatched_words に返す
function readAnswers(data, answers) {
  const chosen = { industry: [], use: [], mood: [], kind: [], tech: [] }, skipped = new Set(), unmatched = [], split = [];
  for (const a of answers ?? []) {
    if (a.value === 'any' && ORDER.includes(a.axis)) { skipped.add(a.axis); continue; }
    if (a.value) {
      if (label(data, a.axis, a.value)) chosen[a.axis].push(a.value);
      else unmatched.push(String(a.value));
      continue;
    }
    if (!a.free_text) continue;
    const r = toTags(data, a.free_text, true);
    for (const t of r.tags) { const [ax, v] = t.split(':'); chosen[ax]?.push(v); }
    split.push(...r.split);
    unmatched.push(...r.rest.split(/[\s,、。]+/).filter((w) => w.length > 1));
  }
  for (const k in chosen) chosen[k] = [...new Set(chosen[k])];
  return { chosen, skipped, unmatched: [...new Set(unmatched)], split };
}

function nextQuestion(data, chosen, skipped, project) {
  const axis = ORDER.find((a) => !chosen[a].length && !skipped.has(a));
  if (!axis) return null;
  const all = Object.keys(data.vocab?.[axis]?.tags ?? {});
  let first = all;
  if (axis === 'use') {
    const ind = chosen.industry.flatMap((t) => label(data, 'industry', t)?.sections ?? []);
    const missing = project ? ind.filter((t) => !project.sections_found.includes(t)) : [];
    first = [...missing, ...ind, ...DEFAULT_USE];
  }
  const order = [...new Set([...first, ...all])].filter((t) => all.includes(t));
  const pick = (t) => ({ id: t, label: label(data, axis, t).label, label_en: label(data, axis, t).label_en, ...(project && axis === 'use' && !project.sections_found.includes(t) ? { missing_on_page: true } : {}) });
  return { axis, text: QUESTION[axis].ja, text_en: QUESTION[axis].en, choices: order.slice(0, SHOW).map(pick), more: order.slice(SHOW).map(pick), skip_value: 'any' };
}

function reason(data, it, hit, role, dropped, text = []) {
  const parts = ORDER.filter((a) => hit[a].length).map((a) => [a, hit[a].map((t) => label(data, a, t))]);
  const ja = parts.length ? `${parts.map(([a, ls]) => `${AXIS_NAME[a][0]}「${ls.map((l) => l.label).join('・')}」`).join('・')}に当たる${role[2]}です。` : `${role[2]}です。`;
  const en = parts.length ? `A ${role[3]} matching ${parts.map(([a, ls]) => `${AXIS_NAME[a][1]} "${ls.map((l) => l.label_en).join(', ')}"`).join(', ')}.` : `A ${role[3]}.`;
  // 外した軸は1つの文にまとめる（3つ外れると同じ文が3回続いたため）
  const dn = ORDER.filter((a) => dropped.includes(a));
  const dj = dn.length ? `${dn.map((a) => AXIS_NAME[a][0]).join('・')}では絞れていません。` : '';
  const de = dn.length ? ` Not narrowed by ${dn.map((a) => AXIS_NAME[a][1]).join(', ')}.` : '';
  const tj = text.length ? `説明に「${text.slice(0, 2).join('」「')}」とあります。` : '';
  const te = text.length ? ` Its description mentions "${text.slice(0, 2).join('", "')}".` : '';
  return { reason: ja + dj + tj, reason_en: en + de + te };
}

// 深いリンク: 当たった札で絞った入口のページ（D-147）。トップより先にこちらを開いてもらう。生きている物だけが items.json に出る
const startHere = (data, it, hit) => (it.deeplinks || []).filter((d) => { const [a, t] = d.tag.split(':'); return (hit[a] || []).includes(t); })
  .map((d) => { const [a, t] = d.tag.split(':'); const l = label(data, a, t); return { tag: d.tag, label: l.label, label_en: l.label_en, url: d.url }; });

// 選択肢: 札で絞り、0件なら外す札をなるべく少なくして引き直す（1つなら 印象 → 業種 → 場面 の順）。外したことは dropped と理由の文で必ず言う
const DROP_SETS = [[], ...DROP.map((a) => [a]), ['mood', 'industry'], ['mood', 'use'], ['industry', 'use'], DROP];
function pickOptions(data, chosen, words) {
  const match = (it, off) => ORDER.every((a) => off.includes(a) || !chosen[a].length || chosen[a].some((t) => (it[a] || []).includes(t)))
    && (!chosen.kind.length || chosen.kind.some((t) => it.kind.includes(t))) && (!chosen.tech.length || chosen.tech.some((t) => it.tech.includes(t)));
  const options = [], dropped = {};
  // 役割ごとに絞る。札は役割で偏る（業種・印象は見本、場面は部品）ので、まとめて絞ると毎回全部外れる
  for (const role of ROLE) {
    const mine = data.items.filter((it) => it.kind.some((k) => role[1].includes(k)));
    let pool = [], off = [];
    for (off of DROP_SETS.filter((s) => s.every((a) => chosen[a].length))) {
      pool = mine.filter((it) => match(it, off));
      if (pool.length) break;
    }
    if (!pool.length) continue; // その役割に当たる件が無い（kind・tech で絞った等）。外したとも言わない
    if (off.length) dropped[role[0]] = off;
    // 外した札は、言い方が説明文にある件を先に並べる（札付けが済むまでの弱い当たり。理由の文でそう言う）
    const loose = [...new Set([...words, ...off.flatMap((a) => chosen[a].flatMap((t) => { const l = label(data, a, t); return [l.label, ...(l.synonyms ?? [])]; }))])]
      .map((w) => w.toLowerCase()).filter((w) => w.length > 1);
    const textHits = (it) => { const s = [it.name, it.what, it.what_en].join(' ').toLowerCase(); return loose.filter((w) => s.includes(w)); };
    const ranked = pool
      .map((it) => { const hit = Object.fromEntries(ORDER.map((a) => [a, chosen[a].filter((t) => (it[a] || []).includes(t))])); return { it, hit, n: ORDER.reduce((s, a) => s + hit[a].length, 0), text: textHits(it), deep: startHere(data, it, hit) }; })
      .sort((x, y) => y.n - x.n || y.deep.length - x.deep.length || y.text.length - x.text.length || x.it.name.localeCompare(y.it.name))
      .slice(0, PER_ROLE);
    for (const { it, hit, text, deep } of ranked) {
      options.push({ id: it.id, label: it.name, role: role[0], ...reason(data, it, hit, role, off, text), url: it.url, ...(deep.length ? { start_here: deep } : {}), frontatlas_page: it.page, what: it.what, ...(it.what_en ? { what_en: it.what_en } : {}), license: it.license || 'not recorded', install: it.install || '', ...(it.pr ? { pr: 'PR (affiliate or paid link)' } : {}) });
    }
  }
  return { options, dropped };
}

export function consult(data, { answers = [], project_path } = {}) {
  if (!data.vocab) return { error: 'FRONT ATLAS data has no vocab yet (old items.json). Use find_frontend_resources instead. Nothing was narrowed.' };
  const { chosen, skipped, unmatched, split } = readAnswers(data, answers);
  let project;
  if (project_path) {
    try { project = readProject(data, project_path); } catch (e) { project = { error: `could not read ${project_path} (${e.code ?? e.message}). Sections were not checked.` }; }
    if (project.error) project = { ...project, sections_found: [] };
    const ind = chosen.industry.flatMap((t) => label(data, 'industry', t)?.sections ?? []);
    if (!project.error && ind.length) project.sections_missing = [...new Set(ind.filter((t) => !project.sections_found.includes(t)))];
  }
  const { options, dropped } = pickOptions(data, chosen, unmatched);
  return {
    understood: Object.fromEntries(Object.entries(chosen).filter(([, v]) => v.length)),
    next_question: nextQuestion(data, chosen, skipped, project && !project.error ? project : null),
    options,
    ...(Object.keys(dropped).length ? { dropped } : {}),
    ...(split.length ? { ask_user_to_choose: split } : {}),
    unmatched_words: unmatched,
    ...(project ? { project } : {}),
    how_to_use: 'Show next_question with its choices (up to 3) plus a free-text "other" answer; for a client without a choice window, list all choices and more as numbered text. Show options with their reason as they are. Call again with every answer so far. When next_question is null, the hearing is done.',
    note: credit(data),
  };
}

// self-check
{
  const T = (label, label_en, synonyms = [], extra = {}) => ({ label, label_en, synonyms, ...extra });
  const it = (id, kind, tags = {}) => ({ id, name: id, url: `https://${id}`, page: `p/${id}`, what: id, kind, use: [], tech: [], ai: [], works_with: [], industry: [], mood: [], ...tags });
  const d = { url: 'u', checked_on: 'd', vocab: {
    industry: { tags: { home: T('住まい', 'Home', ['塗装店'], { sections: ['before-after', 'works'] }), food: T('飲食', 'Food') } },
    use: { tags: { 'before-after': T('前後の比較', 'Before/after', ['施工前']), works: T('事例', 'Works', ['施工事例', 'works']), hero: T('ヒーロー', 'Hero', ['hero']), 'site-whole': T('全体', 'Whole site'), landing: T('LP', 'Landing') } },
    mood: { ambiguous: { プロっぽい: ['trust', 'minimal'] }, tags: { bright: T('明るい', 'Bright', ['明るい']), trust: T('信頼', 'Trust'), minimal: T('ミニマル', 'Minimal') } },
  }, items: [
    it('sankou', ['gallery'], { industry: ['home'], deeplinks: [{ tag: 'industry:home', url: 'https://sankou/home' }, { tag: 'industry:food', url: 'https://sankou/food' }] }),
    it('cocoen', ['library'], { use: ['before-after'] }),
    it('beer', ['library'], { use: ['before-after'], mood: ['bright'] }),
    it('skill', ['ai-skill']),
  ] };
  // 1往復目: 何も無ければ業種を聞く
  let r = consult(d);
  assert.equal(r.next_question.axis, 'industry');
  assert.deepEqual(r.next_question.choices.map((c) => c.id), ['home', 'food']);
  // 自由な文から業種へ。次は場面で、業種の「あるとよい節」が先に来る
  r = consult(d, { answers: [{ axis: 'industry', free_text: '外壁の塗装店です' }] });
  assert.deepEqual(r.understood.industry, ['home']);
  assert.equal(r.next_question.axis, 'use');
  assert.deepEqual(r.next_question.choices.map((c) => c.id), ['before-after', 'works', 'site-whole']);
  assert.ok(r.unmatched_words.includes('外壁の'));
  assert.equal(r.options.find((o) => o.role === 'gallery').id, 'sankou');
  // 業種＋場面＋印象: 場面の札だけ当たる件しか無いと、業種を外して引き直し、外したと言う
  r = consult(d, { answers: [{ axis: 'industry', value: 'home' }, { axis: 'use', value: 'before-after' }, { axis: 'mood', value: 'bright' }] });
  assert.equal(r.next_question, null);
  // t001 の答え（住まい・前後の比較・明るい）: 役割ごとに外す。見本は業種の札の付いたギャラリー、部品は前後の比較の札の付いた件
  assert.deepEqual(r.dropped, { gallery: ['mood', 'use'], parts: ['industry'], skill: ['mood', 'industry', 'use'] }); // 部品の印象は外さずに済む
  const g = r.options.find((o) => o.role === 'gallery'), pt = r.options.find((o) => o.role === 'parts');
  assert.equal(g.id, 'sankou');
  assert.deepEqual(g.start_here.map((x) => x.url), ['https://sankou/home']); // 当たった札の入口だけ
  assert.equal(pt.start_here, undefined);
  assert.equal(g.start_here[0].label, "住まい");
  assert.equal(g.reason, '業種「住まい」に当たる見本です。場面・印象では絞れていません。');
  assert.equal(pt.id, 'beer');
  assert.match(pt.reason, /場面「前後の比較」・印象「明るい」に当たる部品です。業種では絞れていません。/);
  // 札が無くても、外した札の言い方が説明文にある件を先に出し、理由で言う
  { // 札の付いた件が無いと場面を外す。外した札の言い方（前後の比較）が説明文にある件を先に出し、理由で言う
    const e = { ...d, items: [it('aaa', ['library']), it('zzz', ['library'], { what: '前後の比較ができるスライダー' })] };
    const x = consult(e, { answers: [{ axis: 'use', value: 'before-after' }] });
    assert.deepEqual(x.dropped, { parts: ['use'] });
    assert.equal(x.options[0].id, 'zzz');
    assert.equal(x.options[0].reason, '部品です。場面では絞れていません。説明に「前後の比較」とあります。');
    assert.equal(reason({ vocab: {} }, {}, { industry: [], use: [], mood: [] }, ['parts', '', '部品', 'part'], ['mood', 'industry', 'use']).reason, '部品です。業種・場面・印象では絞れていません。');
  }
  // 割れる言い方は選んでもらう。「どれでも」は飛ばす
  r = consult(d, { answers: [{ axis: 'industry', value: 'any' }, { axis: 'mood', free_text: 'プロっぽい' }] });
  assert.equal(r.next_question.axis, 'use');
  assert.deepEqual(r.ask_user_to_choose, [{ word: 'プロっぽい', choose_one: ['trust', 'minimal'] }]);
  // 辞書に無い札の名前は unmatched に返す。vocab の無い古いデータは何もしない
  assert.deepEqual(consult(d, { answers: [{ axis: 'industry', value: 'space' }] }).unmatched_words, ['space']);
  assert.ok(consult({ items: [] }).error);
}

// CLI: node consult.mjs '<answers JSON>' [--project <path>]
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--project');
  const project_path = i >= 0 ? a.splice(i, 2)[1] : undefined;
  let answers;
  try { answers = a[0] ? JSON.parse(a[0]) : []; } catch { console.error('answers must be JSON, e.g. \'[{"axis":"industry","free_text":"塗装店"}]\''); process.exit(2); }
  console.log(JSON.stringify(consult(await load(), { answers, project_path }), null, 1));
}
