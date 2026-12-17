#!/usr/bin/env node
// 手元の package.json を、FRONT ATLAS の公開 JSON（items.json と watch.json）に手元で当てる。依存なし・AI なし。
// 外へ出るのは2つの JSON を取る要求だけ。package.json の中身（依存の名前も）は外へ送らない。
// CLI: node check.mjs [--strict] [--md] <package.json のパス、またはそれがあるフォルダ>
// 終了コード: 0＝確かめた / 1＝確かめられなかった / 2＝--strict を付けていて、dead・archived・license_changed のどれかがある（CI 向け）
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { load, credit, DATA_URL, PERMISSIVE } from './find.mjs';

export const WATCH_URL = 'https://frontatlas.com/data/watch.json';

// 鍵の作り方は、サイト側（site/src/lib/watch.mjs の hashKey・keysOf）とぴったり同じにする。ずれると死んだ物を見落とす。
// 鍵は npm:<パッケージ名（書かれたまま）> と gh:<owner/repo の小文字>。id: の鍵は使わない（id はパッケージ名ではないので、別の物に当たる）
export const hashKey = (key) => createHash('sha256').update(`frontatlas-watch-v1:${key}`).digest('hex').slice(0, 16);

// GitHub の owner/repo を、依存の指定や repository 欄から取り出す（github:o/r・o/r#ref・git+https://github.com/o/r.git・git@github.com:o/r.git）
export const ghOf = (spec) => {
  const s = String(spec ?? '').trim();
  const m = s.match(/^(?:github:)?([a-z\d][\w.-]*)\/([\w.-]+?)(?:\.git)?(?:#.*)?$/i) ?? s.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?]|$)/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
};

const FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const NPM_NAME = /^(@[\w.~-]+\/)?[\w.~-]+$/;
const LOCAL = /^(workspace|file|link|portal):/; // 手元の物。npm の名前としては照らさない
// 代わりの技術を合わせるための、プロジェクトの技術（items.json の tech の札）
const TECH = { react: 'react', 'react-dom': 'react', next: 'react', vue: 'vue', nuxt: 'vue', svelte: 'svelte', '@sveltejs/kit': 'svelte', tailwindcss: 'tailwind', 'solid-js': 'solid', astro: 'astro', lit: 'web-components' };

// package.json の文字列を読む。壊れていたら落ちずに理由を返す（中身は理由に写さない）
export function readPkg(text) {
  let pkg;
  try { pkg = JSON.parse(text); } catch { return { error: 'package.json is not valid JSON. Nothing was checked.' }; }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return { error: 'package.json is not a JSON object. Nothing was checked.' };
  return { pkg };
}

// 依存の一覧。repoOf(名前) は node_modules の中の package.json の repository 欄（無ければ空）。npm の欄が無く repo だけの掲載にも当てるため
export function depsOf(pkg, repoOf = () => '') {
  const deps = new Map(), local = [];
  for (const f of FIELDS) {
    const block = pkg[f];
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
    for (const [name, spec] of Object.entries(block)) {
      if (deps.has(name) || typeof spec !== 'string' || !NPM_NAME.test(name)) continue;
      if (LOCAL.test(spec)) { local.push(name); continue; }
      const real = spec.match(/^npm:((?:@[^/@]+\/)?[^@]+)/)?.[1] ?? name; // "別名": "npm:本当の名前@版"
      const r = repoOf(real);
      const gh = [...new Set([ghOf(spec), ghOf(typeof r === 'string' ? r : r?.url)].filter(Boolean))]; // 版の指定には「/」が無いので ghOf は空になる
      deps.set(name, { name, keys: [`npm:${real}`, ...gh.map((g) => `gh:${g}`)] });
    }
  }
  return { deps: [...deps.values()], local };
}

const overlap = (a = [], b = []) => a.filter((x) => b.includes(x)).length;
const grams = (s) => new Set(Array.from({ length: Math.max(0, String(s ?? '').length - 1) }, (_, i) => s.slice(i, i + 2)));

// pkg を items.json・watch.json に当てる。ネットワークも AI も使わない（試験できるように分けてある）
export function check(pkg, data, watch, { repoOf } = {}) {
  if (!Array.isArray(data?.items)) throw new Error('FRONT ATLAS data: items.json has an unexpected shape. Nothing was checked.');
  if (watch?.v !== 1 || !Array.isArray(watch.rows)) throw new Error(`FRONT ATLAS data: watch.json has an unexpected shape (v=${watch?.v}). Update the plugin. Nothing was checked.`);
  const { deps, local } = depsOf(pkg, repoOf);
  const own = ghOf(typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url); // このプロジェクト自身のリポジトリ（テンプレートやフォーク元が載っている場合）
  if (own) deps.push({ name: `(repository) ${own}`, keys: [`gh:${own}`], self: true });

  const byId = new Map(data.items.map((it) => [it.id, it]));
  const listed = new Map(); // 鍵 → 載っている件（今日開いた物）
  for (const it of data.items) for (const k of [it.npm && `npm:${it.npm}`, it.repo && `gh:${it.repo.toLowerCase()}`]) if (k && !listed.has(k)) listed.set(k, it);
  const rowsOf = new Map(); // ハッシュの鍵 → watch.json の行
  for (const r of watch.rows) for (const k of r.k ?? []) rowsOf.set(k, [...(rowsOf.get(k) ?? []), r]);
  const flagged = new Set(watch.rows.map((r) => r.id).filter(Boolean)); // アーカイブ・ライセンス変更の件は、代わりに出さない

  const projTech = [...new Set(deps.map((d) => TECH[d.name]).filter(Boolean))];
  const alt = (o, want, refLicense) => ({
    name: o.name, url: o.url, frontatlas_page: o.page, what: o.what, ...(o.what_en ? { what_en: o.what_en } : {}), tech: o.tech,
    license: o.license || 'not recorded', install: o.install || (o.npm ? `npm install ${o.npm}` : ''),
    tech_fit: !want.length || !o.tech?.length ? 'unknown' : overlap(o.tech, want) ? 'match' : 'different',
    license_fit: !o.license ? 'not recorded' : o.license === refLicense ? 'same' : PERMISSIVE.has(o.license) ? 'permissive' : 'other',
  });
  const rank = (a) => (a.tech_fit === 'match' ? 0 : a.tech_fit === 'unknown' ? 1 : 2) * 4 + ['same', 'permissive', 'other', 'not recorded'].indexOf(a.license_fit);
  // 死んだ件の代わりは、サイトが選んだ alt（同じ節の似た件）。技術はプロジェクトの技術に合う物を先に並べる
  const altsDead = (r) => (r.alt ?? []).map((id) => byId.get(id)).filter(Boolean).map((o) => alt(o, projTech, null)).sort((a, b) => rank(a) - rank(b));
  // 生きている件（アーカイブ・ライセンス変更）の代わりも、行に alt があればサイトが選んだ物を使う（死んだ件と同じ選び方）
  // 行に alt が無いとき（古い watch.json・サイトが選べなかった件）だけ、手元で選ぶ: 同じ用途の札・技術が合う・ライセンスが同じか寛容、の中で説明文が近い順
  const altsAlive = (it, r) => {
    const want = it.tech?.length ? it.tech : projTech, g = grams(it.what);
    const site = (r.alt ?? []).filter((id) => id !== it.id && !flagged.has(id)).map((id) => byId.get(id)).filter(Boolean).map((o) => alt(o, want, it.license)).sort((a, b) => rank(a) - rank(b));
    if (site.length) return site;
    return data.items
      .filter((o) => o.id !== it.id && !flagged.has(o.id) && overlap(o.use, it.use) && (!want.length || !o.tech?.length || overlap(o.tech, want)) && o.license && (o.license === it.license || PERMISSIVE.has(o.license)))
      .map((o) => ({ o, s: [...grams(o.what)].filter((x) => g.has(x)).length + 2 * overlap(o.use, it.use) + 2 * overlap(o.tech, want) }))
      .sort((a, b) => b.s - a.s || (b.o.github_stars ?? 0) - (a.o.github_stars ?? 0))
      .slice(0, 3).map(({ o }) => alt(o, want, it.license));
  };

  const out = { dead: [], archived: [], license_changed: [], listed: [], not_listed: [] };
  for (const d of deps) {
    const hit = (k) => (k.startsWith('gh:') ? `GitHub repository ${k.slice(3)}` : `npm package ${k.slice(4)}`);
    const rows = new Map(); // 行 → 当たった鍵
    for (const k of d.keys) for (const r of rowsOf.get(hashKey(k)) ?? []) if (!rows.has(r)) rows.set(r, k);
    for (const [r, k] of rows) {
      const it = r.id ? byId.get(r.id) : null;
      const base = { dependency: d.name, matched_by: hit(k) };
      if (r.what === 'dead') out.dead.push({ ...base, since: r.since ?? null,
        fact: `The URL FRONT ATLAS listed for this ${r.since ? `has not opened since ${r.since}` : 'did not open on the last daily check'}. This is about the listed URL (site or repository); it does not say the package was removed from npm.`,
        alternatives: altsDead(r) });
      else if (r.what === 'archived') out.archived.push({ ...base, since: r.since ?? null, name: it?.name, frontatlas_page: it?.page, license: it?.license || 'not recorded',
        fact: `The GitHub repository is archived (${r.since ? `since ${r.since}` : 'since before FRONT ATLAS began recording'}).`,
        alternatives: it ? altsAlive(it, r) : [] });
      else if (r.what === 'license') out.license_changed.push({ ...base, since: r.since ?? null, from: r.from ?? 'not recorded', to: r.to ?? 'not recorded', name: it?.name, frontatlas_page: it?.page,
        fact: `The license name ${r.src === 'github' ? 'detected by GitHub' : 'recorded by FRONT ATLAS'} changed from ${r.from ?? 'not recorded'} to ${r.to ?? 'not recorded'} on ${r.since}. Read the project's own license file before deciding anything.`,
        alternatives: it ? altsAlive(it, r) : [] });
    }
    if (rows.size) continue;
    const k = d.keys.find((x) => listed.has(x));
    if (k) out.listed.push({ dependency: d.name, matched_by: hit(k), frontatlas_page: listed.get(k).page, license: listed.get(k).license || 'not recorded' });
    else if (!d.self) out.not_listed.push(d.name);
  }
  const n = deps.filter((d) => !d.self).length;
  return {
    checked_on: watch.checked_on,
    summary: { dependencies: n, dead: out.dead.length, archived: out.archived.length, license_changed: out.license_changed.length, listed_without_flag: out.listed.length, not_listed: out.not_listed.length, local_skipped: local.length },
    ...out,
    local_skipped: local,
    note: [
      `listed: FRONT ATLAS lists it and its URL opened on ${data.checked_on}. Nothing more is claimed.`,
      'not_listed: FRONT ATLAS has no entry for these, so there is NO judgement. Do not read it as "fine" or "alive".',
      'Licenses are the names FRONT ATLAS recorded. tech_fit and license_fit compare tags and license names only; confirm on the project\'s own site. Nothing here says "safe" or "OK for commercial use".',
      'alternatives are entries that opened today; they are candidates, not drop-in replacements.',
      credit(data),
    ].join(' '),
  };
}

// node_modules の中の package.json から repository 欄を読む（上のフォルダへさかのぼる。手元のファイルだけ）
const repoIn = (dir) => (name) => {
  for (let d = dir; ; d = path.dirname(d)) {
    try { return JSON.parse(fs.readFileSync(path.join(d, 'node_modules', name, 'package.json'), 'utf8')).repository ?? ''; } catch { /* 無ければ上へ */ }
    if (d === path.dirname(d)) return '';
  }
};

// CI で落とすかどうか（--strict）: 3つの一覧のどれかに行がある。not_listed は判定なしなので数えない
export const found = (r) => r.dead.length + r.archived.length + r.license_changed.length > 0;

// 人が読む Markdown（--md。GitHub Action のジョブの要約に使う）。not_listed は「判定なし」と書き、「問題なし」とは書かない
const cell = (s) => String(s ?? '').replace(/[|\n\r]/g, ' ');
export function toMarkdown(r) {
  if (r.error) return `### FRONT ATLAS check\n\nNothing was checked: ${cell(r.error)}\n`;
  const s = r.summary, out = ['### FRONT ATLAS check', '', `Checked ${s.dependencies} dependencies against the list checked on ${r.checked_on}.`, ''];
  const alts = (a = []) => a.map((x) => `[${cell(x.name)}](${x.frontatlas_page ?? x.url})`).join(', ') || '-';
  const table = (title, rows, fact) => { if (rows.length) out.push(`#### ${title} (${rows.length})`, '', '| Dependency | Fact | Alive alternatives |', '|---|---|---|', ...rows.map((x) => `| \`${cell(x.dependency)}\` | ${cell(fact(x))} | ${alts(x.alternatives)} |`), ''); };
  table('Listed URL stopped opening', r.dead, (x) => x.fact);
  table('Archived repository', r.archived, (x) => x.fact);
  table('License changed', r.license_changed, (x) => x.fact);
  if (!found(r)) out.push('No dead URL, archived repository or license change was found among the listed dependencies.', '');
  out.push(`Listed without a flag: ${s.listed_without_flag}. Not listed (no judgement, not "fine"): ${s.not_listed}. Local packages skipped: ${s.local_skipped}.`, '', `<sub>${cell(r.note)}</sub>`, '');
  return out.join('\n');
}

// ファイルを読んで当てる。package.json の問題は { error } で返し、ネットワークの失敗は投げる（どちらも「問題なし」にはしない）
export async function checkFile(p, { itemsUrl = DATA_URL, watchUrl = WATCH_URL } = {}) {
  if (typeof p !== 'string' || !p) return { error: 'Give the path to a package.json (or its folder). Nothing was checked.' };
  let file = path.resolve(p);
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'package.json'); } catch { /* 下で読めずに理由を返す */ }
  // package.json という名前のファイルだけを読む（MCP から別のファイルを読ませないため）
  if (path.basename(file) !== 'package.json') return { error: 'The path must point to a file named package.json (or its folder). Nothing was checked.' };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { error: `Could not read ${file} (${e.code ?? 'error'}). Nothing was checked.` }; }
  const { pkg, error } = readPkg(text);
  if (error) return { error };
  const [data, watch] = await Promise.all([load(itemsUrl), load(watchUrl)]);
  return { file, ...check(pkg, data, watch, { repoOf: repoIn(path.dirname(file)) }) };
}

// 自己検査（作り物の名前だけ。本当に死んだ物の名前はここに書かない）
{
  assert.equal(hashKey('gh:owner/gone'), '34720c0d4d818f7d'); // サイト側の式で作った値。式がずれたらここで落ちる
  assert.deepEqual(['github:Owner/Gone#v1', 'Owner/Gone', 'git+https://github.com/Owner/Gone.git#x', 'git@github.com:Owner/Gone.git', 'https://github.com/Owner/Gone/tree/main/a'].map(ghOf), Array(5).fill('owner/gone'));
  assert.deepEqual(['^1.2.3', '>=1 <2 || 3.x', 'latest', './local', 'npm:@scope/name@^1', 'catalog:', 'https://gitlab.com/a/b', 'gitlab:a/b'].map(ghOf).filter(Boolean), []);
  assert.equal(ghOf('vuejs/core'), 'vuejs/core');
  const it = (id, o = {}) => ({ id, name: id, url: `https://${id}.example/`, page: `p/${id}`, what: `${id} の説明`, kind: ['library'], use: ['components'], tech: ['react'], license: 'MIT', install: '', ...o });
  const data = { url: 'u', checked_on: '2026-12-10', items: [it('ok', { npm: 'ok-ui' }), it('old', { repo: 'O/Old', npm: 'old-ui' }), it('alt-a', { npm: 'alt-a', what_en: 'An alt.' }), it('alt-vue', { tech: ['vue'], license: 'GPL-3.0' }), it('repo-only', { repo: 'x/repo-only' })] };
  const watch = { v: 1, checked_on: '2026-12-10', rows: [
    { k: [hashKey('npm:gone-ui'), hashKey('gh:owner/gone'), hashKey('id:gone')], what: 'dead', since: '2026-12-03', alt: ['alt-vue', 'alt-a', 'no-such-id'] },
    { k: [hashKey('npm:old-ui'), hashKey('gh:o/old')], what: 'archived', since: null, id: 'old' },
    { k: [hashKey('npm:old-ui'), hashKey('gh:o/old')], what: 'license', since: '2026-12-07', from: 'MIT', to: 'Apache-2.0', src: 'github', id: 'old' },
  ] };
  const pkg = { repository: { url: 'git+https://github.com/me/app.git' }, dependencies: { react: '^19.0.0', 'gone-ui': '^1.0.0', 'ok-ui': '1', unknown: '2', mine: 'workspace:*', renamed: 'npm:old-ui@^2' }, devDependencies: { fork: 'github:Owner/Gone#main', viaRepo: '1.0.0', gone: '1' } };
  const r = check(pkg, data, watch, { repoOf: (n) => (n === 'viaRepo' ? { url: 'https://github.com/X/Repo-Only.git' } : '') });
  assert.deepEqual(r.dead.map((x) => x.dependency), ['gone-ui', 'fork']); // npm の名前でも、github: の指定でも当たる。id だけが同じ「gone」は当てない
  assert.deepEqual(r.dead[0].alternatives.map((a) => [a.name, a.tech_fit, a.license_fit]), [['alt-a', 'match', 'permissive'], ['alt-vue', 'different', 'other']]); // 技術が合う物が先。items.json に無い alt は出さない
  assert.deepEqual(r.dead[0].alternatives.map((a) => a.what_en), ['An alt.', undefined]); // 英語の欄はある件だけ出す
  assert.equal(r.dead[0].alternatives[0].install, 'npm install alt-a');
  assert.deepEqual([r.archived[0].dependency, r.archived[0].since, r.license_changed[0].from, r.license_changed[0].to], ['renamed', null, 'MIT', 'Apache-2.0']); // 別名（npm:）の本当の名前で当たる
  assert.ok(r.archived[0].alternatives.length && r.archived[0].alternatives.every((a) => a.name !== 'old' && a.license_fit !== 'other'));
  assert.deepEqual(r.listed.map((x) => x.dependency), ['ok-ui', 'viaRepo']); // npm の欄が無い掲載にも、node_modules の repository で当たる
  assert.deepEqual(r.not_listed, ['react', 'unknown', 'gone']); // 載っていない物は「判定なし」。生きている扱いにしない
  assert.deepEqual(r.local_skipped, ['mine']);
  assert.equal(r.summary.dependencies, 8);
  assert.ok(readPkg('{broken').error && readPkg('[]').error && readPkg('null').error); // 壊れた package.json で落ちずに理由を返す
  assert.deepEqual(check({ dependencies: 'x', devDependencies: ['a'] }, data, watch).summary.dependencies, 0);
  // アーカイブ・ライセンス変更の行に alt があれば、それを使う（自分・印の付いた件・items.json に無い件は出さない）。無ければ手元の選び方
  const withAlt = { ...watch, rows: watch.rows.map((x) => (x.what === 'archived' ? { ...x, alt: ['old', 'alt-vue', 'no-such-id'] } : x)) };
  const r2 = check(pkg, data, withAlt);
  assert.deepEqual(r2.archived[0].alternatives.map((a) => [a.name, a.tech_fit, a.license_fit]), [['alt-vue', 'different', 'other']]);
  assert.deepEqual(r2.license_changed[0].alternatives, r.license_changed[0].alternatives);
  assert.deepEqual([r, check({ dependencies: { 'ok-ui': '1', unknown: '2' } }, data, watch)].map(found), [true, false]); // --strict の終了コード2は、3つの一覧のどれかに行があるときだけ
  assert.throws(() => check(pkg, data, { v: 2, rows: [] }), /unexpected shape/); // 形が変わったら、黙って「問題なし」にしない
  assert.throws(() => check(pkg, {}, watch), /unexpected shape/);
  const md = toMarkdown({ file: 'f', ...r });
  assert.ok(md.includes('#### Listed URL stopped opening (2)') && md.includes('`gone-ui`') && md.includes('[alt-a](p/alt-a)') && !md.includes('No dead URL'));
  const md2 = toMarkdown({ file: 'f', ...check({ dependencies: { unknown: '2' } }, data, watch) });
  assert.ok(md2.includes('No dead URL') && md2.includes('Not listed (no judgement, not "fine"): 1')); // 載っていない物を「問題なし」にしない
  assert.ok(toMarkdown({ error: 'a|b' }).includes('Nothing was checked: a b'));
}

// npx は bin をシンボリックリンクで呼ぶので、本当のパスで比べる
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const args = process.argv.slice(2);
    const r = await checkFile(args.find((a) => !a.startsWith('--')) ?? '.');
    console.log(args.includes('--md') ? toMarkdown(r) : JSON.stringify(r, null, 1));
    // 既定は見つかっても 0（今までの使い方を壊さない。dead は掲載 URL の話で、パッケージが消えたとは限らない）。CI で止めたい人だけ --strict
    if (r.error) process.exitCode = 1;
    else if (args.includes('--strict') && found(r)) process.exitCode = 2;
  } catch (e) {
    console.error(String(e.message ?? e));
    process.exitCode = 1;
  }
}
