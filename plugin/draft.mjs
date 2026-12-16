#!/usr/bin/env node
// FRONT ATLAS draft: 一言から「叩き3案と材料表」を手元に作る（D-148）。AI は呼ばない。依存なし。
// 読むのは公開の items.json と、渡されたときだけ手元のフォルダ（どこへも送らない）。
// 出す物: <フォルダ>/.frontatlas/draft/ に index.html（見比べ）・recipe.json（材料表）・prompt.md（本物を作らせる頼み文）
// CLI: node draft.mjs "沖縄の塗装店のトップページを明るく" [フォルダ] [--data <items.json の場所>] [--out <出力先>]
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, toTags, credit, PERMISSIVE, DATA_URL } from './find.mjs';
import { readProject, pickOptions, label } from './consult.mjs';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const { mood_map: MOOD, directions: DIRS } = JSON.parse(readFileSync(here('./directions.json'), 'utf8'));
const { industries: PLANS } = JSON.parse(readFileSync(here('./sections.json'), 'utf8'));
const CSS = readFileSync(here('./draft.css'), 'utf8');
const SIZES = [12, 14, 16, 20, 24, 32, 40, 56];
const KEYS = ['A', 'B', 'C'];
// shortcut: 部品は素の HTML に入る物（web-components・html-css）を先に選ぶ。React のサイトで合わなくなったら、手元の拡張子から決める
const TECH = ['web-components', 'html-css'];
const COLOR_ROLE = [['bg', '地'], ['ink', '字'], ['accent', '差し色'], ['sub', '副'], ['line', '線']];
const FONT_ROLE = [['head', '見出し'], ['body', '本文'], ['latin', '欧文']];
// 作った道具（7つの役）。外のサービスは「候補」と書き、使ったとは書かない
const MADE = [
  ['一言を読む', 'FRONT ATLAS の言い方の辞書（vocab）', []],
  ['方向を出す', 'FRONT ATLAS の方向の型（directions.json）', []],
  ['骨組みを描く', 'FRONT ATLAS の draft.mjs（AI は呼んでいません）', []],
  ['本物の叩きを作る', 'まだ使っていません。手元の AI に prompt.md を渡します。下は、同じ材料を渡せる候補です。', ['anthropics-skills-frontend-design', 'lovable', 'google-stitch']],
  ['部品を取り出す', '件に記録した入れ方（install）', []],
  ['見せる', '手元の HTML（このページ）', []],
  ['見張る', 'FRONT ATLAS の check.mjs（依存が止まっていないかを見ます）', []],
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = (u) => (/^https?:\/\//.test(u) ? esc(u) : '#'); // http(s) 以外の URL は出さない
const br = (t) => esc(t).replace(/。(?!$)/g, '。<br>'); // 画面の文は「。」で改行
const K = '<span class="kari">仮</span>';
const phr = (t) => String(t).split('|').map((s, i, a) => `<span class="u">${esc(s)}${i === a.length - 1 ? K : ''}</span>`).join(''); // 見出しは「|」の印の所でだけ折る。仮の印は最後の言葉に付ける（印だけが次の行に落ちない）
const ph = (t) => `<div class="ph"><span>${esc(t)}${K}</span></div>`;
const entry = (it) => ({ id: it.id, name: it.name, url: it.url, frontatlas_page: it.page, what: it.what, license: it.license || 'not recorded', install: it.install || '', checked_at: it.checked_at, ...(it.pr ? { pr: 'PR (affiliate or paid link)' } : {}) });
const lic = (l) => (l === 'not recorded' ? '記録なし' : l);
const dark = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 < 150; };

// 3案の方向を選ぶ: A 言葉どおりの読み・B 別の読み・C その業種でよく見る方向。印象の言葉が無ければ、業種でよく見る3つ
export function choose(data, phrase) {
  const { tags, split, rest } = toTags(data, phrase, true);
  const of = (a) => tags.filter((t) => t.startsWith(`${a}:`)).map((t) => t.slice(a.length + 1));
  const industry = of('industry')[0] ?? null;
  const plan = PLANS[industry] ?? PLANS.default;
  const moods = of('mood').filter((m) => MOOD[m]);
  const picks = [];
  const add = (id, reading) => { if (id && picks.length < 3 && !picks.some((p) => p.id === id)) picks.push({ id, reading }); };
  if (moods.length > 1) moods.forEach((m) => add(MOOD[m][0], `「${label(data, 'mood', m).label}」の読み`));
  else if (moods.length) { add(MOOD[moods[0]][0], '言葉どおりの読み'); add(MOOD[moods[0]][1], '別の読み'); }
  // 割れる言い方（おしゃれ など）は、2つの読みをそのまま A と B にする
  else for (const s of split) for (const m of s.choose_one) add((MOOD[m] ?? []).find((id) => !picks.some((p) => p.id === id)), `「${s.word}」を「${label(data, 'mood', m)?.label ?? m}」と読んだ案`);
  for (const id of [...plan.common, ...DIRS.map((d) => d.id)]) add(id, industry && PLANS[industry] ? 'この業種でよく見る方向' : 'よく使われる方向');
  // 一言の中の業種の言い方（「塗装店」など）。ヒーローの小さな札に使う。利用者の言葉なので作り物ではない
  const l = industry && label(data, 'industry', industry);
  const word = l ? [l.label, ...(l.synonyms ?? [])].filter((w) => phrase.toLowerCase().includes(w.toLowerCase())).sort((x, y) => y.length - x.length)[0] : undefined;
  return { industry, plan, moods, word, picks: picks.map((p, i) => ({ key: KEYS[i], reading: p.reading, dir: DIRS.find((d) => d.id === p.id) })), understood: tags, unmatched: rest.split(/[\s,、。]+/).filter((w) => w.length > 1) };
}

// 節の部品: 「入れる部品」は、記録のライセンスが寛容で、入れ方があり、技術が合う1件だけ。ほかは「仕組みだけ参考にした物」（入れない）
function partsFor(data, use) {
  const pool = data.items.filter((it) => (it.use || []).includes(use)).sort((x, y) => (y.github_stars ?? 0) - (x.github_stars ?? 0) || x.name.localeCompare(y.name));
  const rank = (it) => { const i = TECH.findIndex((t) => (it.tech || []).includes(t)); return i < 0 ? 9 : i; };
  const fit = (it) => PERMISSIVE.has(it.license) && it.install && rank(it) < 9;
  const part = pool.filter(fit).sort((x, y) => rank(x) - rank(y))[0];
  return { parts: part ? [entry(part)] : [], mechanism_only: pool.filter((it) => !fit(it)).slice(0, 2).map(entry) };
}

// 1案の材料表
function recipeOf(data, c, pick, project, seen) {
  const d = pick.dir;
  const colors = { ...d.colors };
  // 手元のサイトの色は A 案の差し色にだけ使う（3案とも同じ色にすると見比べにならない）
  // shortcut: 地との見分けやすさは確かめていない。読みにくい色が来たら、コントラスト比で落とす
  const own = pick.key === 'A' && project?.colors?.[0];
  if (own) { colors.accent = own; colors.on_accent = dark(own) ? '#FFFFFF' : '#1A1A1A'; }
  // 書体は公開データに件がある物だけ。件が消えていたら読み込まず、端末の字に任せる
  const fonts = FONT_ROLE.filter(([r]) => d.fonts[r]).map(([r, role]) => {
    const f = d.fonts[r], it = data.items.find((x) => x.id === f.item);
    return it ? { role, key: r, family: f.family, weights: f.weights, weight: f.weight, fallback: f.fallback, item: entry(it) } : { role, key: r, family: null, weight: f.weight, fallback: f.fallback, item: null };
  });
  const sections = c.plan.sections.map((s) => ({
    id: s.id, title: s.kind === 'hero' ? 'ヒーロー' : s.title, kind: s.kind, layout: s.kind === 'hero' ? d.hero : d.sections[s.kind],
    ...(s.use ? { use: s.use, ...partsFor(data, s.use) } : { parts: [], mechanism_only: [] }),
    ...(project?.files_read && s.use && !project.sections_found.includes(s.use) ? { missing_on_site: true } : {}),
  }));
  // 参考にした所: 業種と印象の札で絞った入口（深いリンク）だけ。3案で同じ見本を重ねない
  const refs = pickOptions(data, { industry: c.industry ? [c.industry] : [], mood: d.mood.slice(0, 1) }, [], seen)
    .options.filter((o) => o.role === 'gallery' && o.start_here);
  seen.push(...refs.map((o) => o.id));
  return {
    key: pick.key, reading: pick.reading,
    direction: { id: d.id, name: d.name, line: d.line, how: d.how, header: d.header, hero: d.hero, heading: d.heading, space: d.space, shape: d.shape },
    colors, ...(own ? { accent_from_site: true } : {}), fonts, sections,
    references: refs.map((o) => ({ id: o.id, name: o.label, links: o.start_here.map((x, i, all) => ({ tag: x.tag, label: all.filter((y) => y.tag === x.tag).length > 1 ? `${x.label} ${all.slice(0, i).filter((y) => y.tag === x.tag).length + 1}` : x.label, url: x.url })), ...(o.pr ? { pr: o.pr } : {}) })),
  };
}

// ---------- 骨組みの HTML ----------
const HERO = {
  center: (h) => `<div class="hero h-center"><div class="in">${h.kick}${h.h1}${h.lead}${h.btns}${ph(h.photo)}</div></div>`,
  split: (h) => `<div class="hero h-split"><div class="cols"><div class="txt">${h.kick}${h.h1}${h.lead}${h.btns}</div>${ph(h.photo)}</div><ul class="tape">${h.titles.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`,
  overlay: (h) => `<div class="hero h-overlay">${ph(h.photo)}<div class="txt"><div class="in">${h.kick}${h.h1}${h.lead}${h.btns}</div></div></div>`,
  overlap: (h) => `<div class="hero h-overlap"><div class="in cols"><div>${h.kick}${h.h1}${h.lead}${h.btns}</div><div class="pics">${ph(h.photo)}${ph('もう1枚の写真')}</div></div></div>`,
  plate: (h) => `<div class="hero h-plate">${ph(h.photo)}<div class="in"><div class="plate">${h.kick}${h.h1}${h.lead}${h.btns}</div><dl class="facts">${h.facts.map((f) => `<div><dt>${esc(f)}</dt><dd>ここに書きます${K}</dd></div>`).join('')}</dl></div></div>`,
  type: (h) => `<div class="hero h-type"><div class="in">${h.h1}<div class="row">${h.kick || '<span></span>'}<div class="side">${h.lead}${h.btns}</div></div></div>${ph(h.photo)}</div>`,
  arch: (h) => `<div class="hero h-arch"><div class="in cols"><div>${h.kick}${h.h1}${h.lead}${h.btns}</div><div class="pics">${ph(h.photo)}${ph('もう1枚')}</div></div></div>`,
  tate: (h) => `<div class="hero h-tate"><div class="in cols">${ph(h.photo)}<div><div class="tate">${h.kick}${h.h1}${h.lead}</div>${h.btns}</div></div></div>`,
};
const item = (cls, s, f) => `<ol class="${cls}">${s.items.map((x) => `<li><span class="n"></span><h3>${esc(x)}${K}</h3><p>${br(s.text)}</p></li>`).join('')}</ol>`;
const BODY = {
  'before-after': (s) => `<div class="ba"><p>${br(s.text)}</p><div class="cmp" style="--p:50%"><div class="ph after"><span>${esc(s.labels[1])}${K}</span></div><div class="ph before"><span>${esc(s.labels[0])}${K}</span></div><input type="range" min="0" max="100" value="50" aria-label="前と後を比べる"></div></div>`,
  gallery: (s) => `<div class="gal">${s.items.map(ph).join('')}</div>`,
  cards: (s) => item('cards', s),
  steps: (s) => item('steps', s),
  quotes: (s) => `<div class="quotes">${s.items.map((x) => `<figure><blockquote>${br(s.text)}${K}</blockquote><figcaption>${esc(x)}${K}</figcaption></figure>`).join('')}</div>`,
  faq: (s) => `<div class="faq">${s.items.map((x, i) => `<details${i ? '' : ' open'}><summary><span>${esc(x)}${K}</span></summary><p>${br(s.text)}</p></details>`).join('')}</div>`,
  statement: (s) => `<p class="stmt">${br(s.text)}${K}</p>`,
  menu: (s) => `<ul class="menu">${s.items.map((x) => `<li>${ph('料理の写真')}<span class="nm">${esc(x)}${K}</span><span class="pr">価格${K}</span><span class="ds">${esc(s.text)}</span></li>`).join('')}</ul>`,
  about: (s) => `<div class="about">${ph(s.photo)}<div class="tx"><p>${br(s.text)}${K}</p></div></div>`,
  access: (s) => `<div class="access">${ph(s.photo)}<dl>${s.items.map((x) => `<div><dt>${esc(x)}</dt><dd>ここに書きます${K}</dd></div>`).join('')}</dl></div>`,
};

function siteHtml(c, r, project) {
  const d = r.direction, k = r.key, plan = c.plan.sections;
  const name = project?.name ? esc(project.name) : `店名${K}`;
  const font = (key) => { const f = r.fonts.find((x) => x.key === key); return f && `${f.family ? `'${f.family}',` : ''}${f.fallback}`; };
  const vars = [...Object.entries(r.colors).map(([n, v]) => `--${n.replace('_', '-')}:${v}`),
    `--head:${font('head')}`, `--body:${font('body')}`, ...(font('latin') ? [`--latin:${font('latin')}`] : []),
    `--hw:${r.fonts.find((x) => x.key === 'head').weight}`, `--bw:${r.fonts.find((x) => x.key === 'body').weight}`,
    `--sec:${d.space.section}px`, `--sec-n:${d.space.section_narrow}px`, `--w:${d.space.width}px`, `--r:${d.shape.radius}px`, `--b:${d.shape.border}px`].join(';');
  const rest = plan.filter((s) => s.kind !== 'hero');
  const h = plan.find((s) => s.kind === 'hero');
  const hero = HERO[d.hero]({
    kick: c.word ? `<span class="kick">${esc(c.word)}</span>` : '', h1: `<h1>${phr(h.title)}</h1>`, lead: `<p class="lead">${br(h.text)}${K}</p>`, photo: h.photo, facts: h.facts, titles: rest.map((s) => s.title),
    btns: `<div class="btns"><a class="btn" href="#${k}-${rest.at(-1).id}">${esc(h.buttons[0])}</a><a class="btn ghost" href="#${k}-${rest[0].id}">${esc(h.buttons[1])}</a></div>`,
  });
  const secs = rest.map((s) => {
    const rs = r.sections.find((x) => x.id === s.id);
    const inner = s.kind === 'cta'
      ? `<div class="cta"><div><h2>${esc(s.title)}</h2><p>${br(s.text)}${K}</p></div><div class="btns">${s.buttons.map((b, i) => `<a class="btn${i ? ' ghost' : ''}" href="#${k}-${s.id}">${esc(b)}</a>`).join('')}</div></div>`
      : `<div class="hd"><h2>${esc(s.title)}${rs.missing_on_site ? '<span class="kari">今のサイトに無い節</span>' : ''}</h2></div><div class="bd">${BODY[s.kind](s)}</div>`;
    return `<section class="sec k-${s.kind} v-${rs.layout}" id="${k}-${s.id}"><div class="in">${inner}</div></section>`;
  }).join('\n');
  return `<div class="site" data-k="${k}" data-d="${d.id}" data-head="${d.heading}" data-top="${d.header}" data-btn="${d.shape.button}" style="${vars}">
<header class="top"><div class="strip"><div class="in"><span>電話番号${K}　受付時間${K}</span></div></div><div class="in"><span class="name">${name}</span><nav>${rest.slice(0, 5).map((s) => `<a href="#${k}-${s.id}">${esc(s.title)}</a>`).join('')}</nav></div></header>
${hero}
${secs}
<footer class="foot"><div class="in">${name}</div></footer>
</div>`;
}

// 横の欄（材料）。件の無い見出しは出さない
function matHtml(data, r, made) {
  const a = (u, t, pr) => `<a href="${href(u)}" target="_blank" rel="${pr ? 'sponsored ' : ''}noopener noreferrer">${esc(t)}</a>${pr ? '<span class="fa-pr">PR</span>' : ''}`;
  const block = (title, note, rows) => (rows.length ? `<h3>${title}</h3>${note ? `<p>${note}</p>` : ''}<ul>${rows.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
  const partRow = (s, p) => `<small>節: ${esc(s.title)}</small>${a(p.url, p.name, p.pr)}<small>${esc(p.what)}</small><small>ライセンス: ${esc(lic(p.license))}</small>${p.install ? `<code>${esc(p.install)}</code>` : ''}<small>確認した日: ${esc(String(p.checked_at ?? '').slice(0, 10))}</small>`;
  return `<div class="fa-mat" data-k="${r.key}">
<h2>${r.key} ${esc(r.direction.name)}</h2><p>${br(r.direction.how)}</p>
${block('参考にした所', '開くと、相手のサイトに移ります。', r.references.flatMap((x) => x.links.map((l) => `${a(l.url, `${x.name}（${l.label}）`, x.pr)}`)))}
${block('入れる部品', '本物を作るときに入れます。<br>骨組みには入れていません。', r.sections.flatMap((s) => s.parts.map((p) => partRow(s, p))))}
${block('仕組みだけ参考にした物', '入れません。<br>節の組み方を見る先です。', r.sections.flatMap((s) => s.mechanism_only.map((p) => partRow(s, p))))}
${block('書体', '', r.fonts.filter((f) => f.item).map((f) => `<small>${f.role}</small>${esc(f.family)}<br>${a(f.item.url, f.item.name, f.item.pr)}<small>ライセンス: ${esc(lic(f.item.license))}</small>`))}
${block('色', '', COLOR_ROLE.map(([n, role]) => `<span class="fa-sw" style="background:${r.colors[n]}"></span>${role} ${r.colors[n]}${n === 'accent' && r.accent_from_site ? '<small>今のサイトの色です。</small>' : ''}`))}
${block('作った道具', '', made.map((m) => `<small>${esc(m.role)}</small>${br(m.with)}${m.candidates.map((p) => `<br>${a(p.url, p.name, p.pr)}`).join('')}`))}
<p class="fa-foot">ライセンスは、相手が示している物を記録したものです。<br>公開の前に、相手のサイトで確かめてください。<br>データを確かめた日: ${esc(data.checked_on)}</p>
</div>`;
}

const SCRIPT = `const q=(s)=>[...document.querySelectorAll(s)],wrap=document.querySelector('.fa-wrap');
function show(k){q('[data-k]').forEach((e)=>e.matches('button')?e.setAttribute('aria-pressed',e.dataset.k===k):e.classList.toggle('on',e.dataset.k===k));history.replaceState(null,'','#'+k)}
q('.fa-pick').forEach((b)=>b.onclick=()=>{show(b.dataset.k);scrollTo(0,0)});
const tog=(sel,cls)=>()=>{const on=wrap.classList.toggle(cls);q(sel)[0].setAttribute('aria-pressed',on)};
q('.fa-sp')[0].onclick=tog('.fa-sp','sp');q('.fa-open')[0].onclick=q('.fa-close')[0].onclick=tog('.fa-open','open');
q('.cmp input').forEach((i)=>i.oninput=()=>i.parentElement.style.setProperty('--p',i.value+'%'));
show(/^#[ABC]$/.test(location.hash)?location.hash.slice(1):'A');`;

function pageHtml(data, phrase, c, recipes, project, made) {
  // Google Fonts は利用者のブラウザが読む（外への通信はこれだけ）
  const fam = {};
  for (const r of recipes) for (const f of r.fonts) if (f.family) fam[f.family] = [...new Set([...(fam[f.family] ?? []), ...f.weights])].sort();
  const gf = Object.keys(fam).length ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${Object.entries(fam).map(([f, w]) => `family=${f.replace(/ /g, '+')}:wght@${w.join(';')}`).join('&amp;')}&amp;display=swap">` : '';
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>叩き3案の見比べ</title>
${gf}
<style>
${CSS}</style></head><body>
<div class="fa-bar" role="toolbar" aria-label="案の切り替え">
${recipes.map((r) => `<button class="fa-pick" data-k="${r.key}" aria-pressed="false"><b>${r.key}</b>${esc(r.direction.name)}</button>`).join('')}
<span class="fa-gap"></span><button class="fa-sp" aria-pressed="false">スマホの幅</button><button class="fa-open" aria-pressed="false">材料を見る</button>
</div>
<p class="fa-note">「${esc(phrase)}」の骨組みです。<br>文と写真は仮です。<br>組み方・色・字を見比べてください。</p>
${recipes.map((r) => `<p class="fa-why" data-k="${r.key}"><b>${r.key} ${esc(r.direction.name)}</b>${esc(r.direction.line)}<br>（${esc(r.reading)}）</p>`).join('')}
<div class="fa-wrap"><main class="fa-stage">
${recipes.map((r) => siteHtml(c, r, project)).join('\n')}
</main><aside class="fa-side" aria-label="材料"><button class="fa-close">閉じる</button>
${recipes.map((r) => matHtml(data, r, made)).join('\n')}
</aside></div>
<script>${SCRIPT}</script>
</body></html>
`;
}

function promptMd(data, phrase, recipes) {
  const list = (rows) => (rows.length ? rows.map((x) => `  - ${x}`).join('\n') : '  - なし');
  return `# 叩き3案を本物にする頼み文

元の一言: 「${phrase}」

## 頼むこと

下の材料で、トップページを3案（${recipes.map((r) => r.key).join('・')}）作ってください。
骨組み（同じフォルダの index.html）と同じ方向・色・字・節の並びを守り、仕上げを本物にしてください。
3案は色の差し替えにせず、ヒーローの組み方・見出しの扱い・密度を案ごとに変えてください。
細かい材料は、同じフォルダの recipe.json にあります。

## 守ること

- 店名・数字・実績・価格・お客様の声を作らない。分からない所は「仮」と印を付けて空けておく。
- 写真を勝手に入れない。写真の枠は枠のまま残し、何の写真が要るかを書く。
- 「入れる部品」だけを入れる。「仕組みだけ参考にした物」は入れず、組み方の参考にとどめる。
- 部品のライセンス表示を残す。ライセンスは FRONT ATLAS の記録なので、公開の前に相手のサイトで確かめる。
- 参考にした所の画面・画像・文・コードを写さない。
- 字の大きさは ${SIZES.join('/')}px だけ。余白は8の倍数（16未満は4と12も可）。押す所の高さは 44px 以上。

${recipes.map((r) => `## 案 ${r.key}: ${r.direction.name}（${r.reading}）

- 方向: ${r.direction.line}
- 組み方: ${r.direction.how}
- 色: ${COLOR_ROLE.map(([n, role]) => `${role} ${r.colors[n]}`).join('、')}
- 書体: ${r.fonts.filter((f) => f.family).map((f) => `${f.role} ${f.family}`).join('、') || '端末の字'}
- 節の並び: ${r.sections.map((s) => s.title).join(' → ')}
- 入れる部品:
${list(r.sections.flatMap((s) => s.parts.map((p) => `${s.title}: ${p.name}（ライセンスの記録: ${lic(p.license)}）\`${p.install}\` ${p.url}${p.pr ? '（PR）' : ''}`)))}
- 仕組みだけ参考にした物（入れない）:
${list(r.sections.flatMap((s) => s.mechanism_only.map((p) => `${s.title}: ${p.name} ${p.url}${p.pr ? '（PR）' : ''}`)))}
- 参考にした所（開いて雰囲気を見るだけ）:
${list(r.references.flatMap((x) => x.links.map((l) => `${x.name}（${l.label}）${l.url}${x.pr ? '（PR）' : ''}`)))}
`).join('\n')}
---
${credit(data)}
`;
}

// 組み立て（書き込まない）
export function build(data, phrase, project) {
  if (!data.vocab) throw new Error('FRONT ATLAS data has no vocab (old items.json). Nothing was drafted.');
  const c = choose(data, phrase);
  const seen = [];
  const options = c.picks.map((p) => recipeOf(data, c, p, project, seen));
  const made_with = MADE.map(([role, w, ids]) => ({ role, with: w, candidates: ids.map((id) => data.items.find((it) => it.id === id)).filter(Boolean).map(entry) }));
  const recipe = {
    phrase, understood: c.understood, unmatched_words: c.unmatched, industry: c.industry, data_checked_on: data.checked_on,
    ...(project ? { project } : {}), options, made_with,
    note: `${credit(data)} Licenses are as recorded by FRONT ATLAS; confirm on each project's site before shipping.`,
  };
  return { html: pageHtml(data, phrase, c, options, project, made_with), recipe, prompt: promptMd(data, phrase, options) };
}

// 手元に書き出す。出力先は out_dir、無ければ <project_path または今のフォルダ>/.frontatlas/draft
export function draft(data, { phrase, project_path, out_dir } = {}) {
  if (!phrase?.trim()) return { error: 'phrase is required, e.g. "沖縄の塗装店のトップページを明るく". Nothing was drafted.' };
  let project;
  if (project_path) {
    try { project = readProject(data, project_path); } catch (e) { return { error: `could not read ${project_path} (${e.code ?? e.message}). Nothing was drafted.` }; }
  }
  const out = resolve(out_dir ?? join(project_path ?? process.cwd(), '.frontatlas', 'draft'));
  const b = build(data, phrase.trim(), project);
  mkdirSync(out, { recursive: true });
  const files = { index: join(out, 'index.html'), recipe: join(out, 'recipe.json'), prompt: join(out, 'prompt.md') };
  writeFileSync(files.index, b.html);
  writeFileSync(files.recipe, JSON.stringify(b.recipe, null, 1));
  writeFileSync(files.prompt, b.prompt);
  return {
    out_dir: out, files,
    options: b.recipe.options.map((r) => ({ key: r.key, direction: r.direction.name, reading: r.reading, line: r.direction.line, parts: r.sections.flatMap((s) => s.parts.map((p) => p.name)), references: r.references.length })),
    understood: b.recipe.understood, unmatched_words: b.recipe.unmatched_words,
    ...(project ? { project: { files_read: project.files_read, name: project.name ?? null } } : {}),
    how_to_use: 'Open files.index in a browser for the user (A/B/C switch, phone width, materials panel). Then rebuild the three options for real from files.recipe and files.prompt, ask one line ("B, more whitespace"), refine the chosen one, and keep recipe.json. Never invent shop names, numbers, reviews or photos; keep license notices.',
    note: credit(data),
  };
}

// self-check
{
  const ids = new Set(DIRS.map((d) => d.id));
  assert.equal(ids.size, 8);
  for (const id of [...Object.values(MOOD).flat(), ...Object.values(PLANS).flatMap((p) => p.common)]) assert.ok(ids.has(id), `方向の型が無い: ${id}`);
  // 8つの型は組み方が違う: ヒーローと見出しの飾りは型ごとに別。節の組み方の並びも同じ物が無い
  assert.equal(new Set(DIRS.map((d) => d.hero)).size, 8);
  assert.equal(new Set(DIRS.map((d) => d.heading)).size, 8);
  assert.equal(new Set(DIRS.map((d) => JSON.stringify(d.sections))).size, 8);
  // 型の言う組み方が CSS と描き方にある（json と css がずれたら落ちる）
  for (const d of DIRS) {
    assert.ok(HERO[d.hero] && CSS.includes(`.h-${d.hero}`) && CSS.includes(`[data-head=${d.heading}]`), d.id);
    for (const [kind, v] of Object.entries(d.sections)) assert.ok(BODY[kind] || kind === 'cta', kind), assert.ok(CSS.includes(`.v-${v}`), `${d.id} ${kind} ${v}`);
  }
  for (const p of Object.values(PLANS)) for (const s of p.sections) assert.ok(s.kind === 'hero' || DIRS.every((d) => d.sections[s.kind]), s.kind);
  // 字の大きさは刻みの中。clamp と vw は無い。余白は8の倍数（4と12も可）
  const sizes = (t) => [...t.matchAll(/font(?:-size)?:[^;}"]*?(\d+)px/g)].map((m) => +m[1]);
  const checkCss = (t) => {
    for (const n of sizes(t)) assert.ok(SIZES.includes(n), `字の大きさが刻みの外: ${n}px`);
    assert.ok(!/clamp\(|\d(vw|cqw)\b/.test(t), 'clamp か vw がある');
    for (const m of t.matchAll(/(?:padding|margin|gap)(?:-[a-z]+)?:([^;}"]+)/g)) for (const n of m[1].matchAll(/(\d+)px/g)) assert.ok(+n[1] % 8 === 0 || [4, 12].includes(+n[1]), `余白が刻みの外: ${m[0]}`);
  };
  checkCss(CSS);
  // 2つの一言で3案が出る（小さな作り物のデータで）
  const T = (label, synonyms = []) => ({ label, label_en: label, synonyms });
  const it = (id, kind, x = {}) => ({ id, name: id, url: `https://${id}.example`, page: `p/${id}`, what: id, kind, use: [], tech: [], industry: [], mood: [], checked_at: '2026-01-01T00:00:00Z', ...x });
  const d = { url: 'u', checked_on: '2026-01-01', vocab: {
    industry: { tags: { home: T('住まい', ['塗装店']), food: T('飲食', ['カフェ']) } },
    use: { tags: { 'before-after': T('前後の比較'), faq: T('FAQ', ['よくある質問']) } },
    mood: { ambiguous: { おしゃれ: ['premium', 'minimal'] }, tags: { bright: T('明るい', ['明るく']), premium: T('高級', ['高級感']), minimal: T('ミニマル') } },
  }, items: [
    ...[...new Set(DIRS.flatMap((x) => Object.values(x.fonts).map((f) => f.item)))].map((id) => it(id, ['font'], { license: 'OFL-1.1' })),
    it('g1', ['gallery'], { industry: ['home'], deeplinks: [{ tag: 'industry:home', url: 'https://g1.example/home' }] }),
    it('g2', ['gallery'], { industry: ['home', 'food'], mood: ['premium'], deeplinks: [{ tag: 'industry:home', url: 'https://g2.example/home' }, { tag: 'mood:premium', url: 'javascript:alert(1)' }] }),
    it('wc', ['library'], { use: ['before-after'], tech: ['web-components'], license: 'MIT', install: 'npm i wc', github_stars: 1 }),
    it('jq', ['library'], { use: ['before-after'], tech: ['html-css'], license: 'MIT', install: 'npm i jq', github_stars: 99 }),
    it('blocks', ['ui-components'], { use: ['faq', 'before-after'], tech: ['react'], pr: true }),
  ] };
  const has = new Set(d.items.map((x) => x.id));
  for (const [q, want] of [['沖縄の塗装店のトップページを明るく', ['bright-white', 'bright-color', 'trust']], ['高級感のあるカフェのサイト', ['premium-dark', 'premium-quiet', 'natural']]]) {
    const b = build(d, q, undefined);
    assert.deepEqual(b.recipe.options.map((o) => o.direction.id), want); // 3案の方向が互いに違う
    for (const o of b.recipe.options) {
      for (const f of o.fonts) assert.ok(has.has(f.item.id)); // 書体は全部データにある
      for (const s of o.sections) for (const p of [...s.parts, ...s.mechanism_only]) assert.ok(has.has(p.id)); // 部品も全部データにある
      assert.ok(o.references.every((x) => has.has(x.id) && x.links.length));
    }
    checkCss(b.html.replace(/<script>[\s\S]*?<\/script>/, ''));
    assert.ok(!b.html.includes('javascript:')); // http(s) 以外の URL は出さない
  }
  const o = build(d, '沖縄の塗装店のトップページを明るく').recipe.options;
  const ba = o[0].sections.find((s) => s.id === 'before-after');
  assert.deepEqual(ba.parts.map((p) => p.id), ['wc']); // 素の HTML に入る物を先に。星の数より技術
  assert.deepEqual(ba.mechanism_only.map((p) => [p.id, p.license, p.pr]), [['blocks', 'not recorded', 'PR (affiliate or paid link)']]); // 入れる部品と混ぜない。ライセンスは記録どおり
  assert.equal(new Set(o.flatMap((x) => x.references.map((y) => y.id))).size, o.flatMap((x) => x.references).length); // 3案で見本を重ねない
  assert.deepEqual(choose(d, 'おしゃれなカフェ').picks.map((p) => p.dir.id), ['premium-dark', 'minimal', 'natural']); // 割れる言い方は2つの読み
  assert.equal(choose(d, 'なにかのサイト').picks.length, 3); // 何も当たらなくても3案
  // 利用者の一言はそのまま HTML に入れない。件が消えた書体は読み込まない
  assert.ok(!build(d, '<script>alert(1)</script>塗装店').html.includes('<script>alert(1)'));
  const gone = build({ ...d, items: d.items.filter((x) => x.id !== 'mplus-fonts') }, '塗装店を明るく');
  assert.ok(!gone.html.includes('M+PLUS') && gone.recipe.options[0].fonts[0].item === null);
}

// npx は bin をリンク越しに呼ぶので、実体のパスで比べる
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const a = process.argv.slice(2), opt = {};
  const usage = '使い方: node draft.mjs "一言" [フォルダ] [--data <items.json の場所>] [--out <出力先>]';
  if (a.includes('--help') || a.includes('-h')) { console.log(usage); process.exit(0); }
  for (const f of ['--data', '--out']) { const i = a.indexOf(f); if (i >= 0) { opt[f] = a.splice(i, 2)[1]; if (!opt[f] || opt[f].startsWith('-')) { console.error(`${f} の値がありません。\n${usage}`); process.exit(2); } } }
  // 知らない旗を一言として扱わない（--help を一言にして書き出した）
  const bad = a.find((x) => x.startsWith('-'));
  if (bad || !a[0]) { console.error(`${bad ? `知らない旗です: ${bad}\n` : ''}${usage}`); process.exit(2); }
  try {
    const r = draft(await load(opt['--data'] ?? DATA_URL), { phrase: a[0], project_path: a[1], out_dir: opt['--out'] });
    if (r.error) { console.error(r.error); process.exit(1); }
    console.log(`叩き3案を書き出しました: ${r.files.index}`);
    for (const o of r.options) console.log(`  ${o.key} ${o.direction}（${o.reading}）`);
    console.log(`材料表: ${r.files.recipe}\n頼み文: ${r.files.prompt}`);
  } catch (e) { console.error(String(e.message ?? e)); process.exit(1); }
}
