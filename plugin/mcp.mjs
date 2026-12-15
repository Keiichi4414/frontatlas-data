#!/usr/bin/env node
// FRONT ATLAS MCP server (stdio). No dependencies. It only reads the public JSON at https://frontatlas.com/data/items.json and /data/watch.json.
// Minimal MCP: initialize, tools/list, tools/call, ping. Messages are newline-delimited JSON-RPC 2.0.
import readline from 'node:readline';
import { load, search, credit, toTags } from './find.mjs';
import { checkFile } from './check.mjs';
import { consult } from './consult.mjs';

const TOOL = {
  name: 'find_frontend_resources',
  description: 'Search FRONT ATLAS, a list of front-end references checked daily for liveness: AI skills, plugins, MCP servers, UI components, libraries, motion, 3D, galleries, fonts, colors. Only items that opened on the last daily check are listed. Returns name, URL, license, install command and the FRONT ATLAS page. Descriptions (what) are in Japanese; what_en is the English version.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to match, e.g. "carousel", "scroll animation", "dashboard". Japanese words are mapped to tags (understood_as)' },
      kind: { type: 'string', description: 'gallery, ui-components, library, github-repo, motion, 3d, ai-skill, plugin, mcp, ai-service, cli, color, font, asset, generator, trend-source, newsletter, media, person, list' },
      use: { type: 'string', description: 'components, library, site-whole, motion, landing, hero, dashboard, mobile, font, color, 3d, ai-make, skill, plugin, ...' },
      tech: { type: 'string', description: 'react, vue, svelte, tailwind, html-css, shadcn, solid, astro, web-components' },
      ai: { type: 'string', description: 'claude, chatgpt, gemini, cursor, copilot, grok, agent-skills' },
      industry: { type: 'string', description: 'Industry of the site being built (FRONT ATLAS judgement, galleries first): home, food, beauty, health, education, professional, saas, retail, travel, recruit, b2b, portfolio' },
      mood: { type: 'string', description: 'Look and feel (FRONT ATLAS judgement): bright, trust, premium, friendly, natural, minimal, techy, bold, playful, japanese' },
      permissive: { type: 'boolean', description: 'Only items with a permissive open-source license recorded (MIT, Apache-2.0, BSD, ISC, CC0, Zlib, Unlicense)' },
      limit: { type: 'number', description: '1-50, default 10' },
    },
  },
};

// 手元の package.json を読む道具。AI は呼ばず、依存の名前も外へ送らない（取るのは2つの公開 JSON だけ）
const CHECK = {
  name: 'check_project',
  description: 'Check a local package.json against FRONT ATLAS (front-end references opened daily). Reports dependencies whose listed URL stopped opening, whose GitHub repository is archived, or whose recorded license name changed in the last 90 days, each with live alternatives (license as recorded, install command, tech_fit and license_fit). The file is read locally; only two public JSON files are downloaded and no dependency name is sent anywhere. Dependencies FRONT ATLAS does not list come back under not_listed, which means no judgement, not "fine". It never says a package is safe or OK for commercial use.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Absolute path to a package.json, or to the folder that contains it' } },
    required: ['path'],
  },
};

// 相談の1往復。AI は呼ばない。問いの木と、データから選んだ選択肢（理由つき）を返す。project_path は手元で読むだけ
const CONSULT = {
  name: 'consult_design',
  description: 'Run one round of a front-end design consultation with FRONT ATLAS. Use when the user wants to improve or build a website and is unsure about direction, look and feel, which sections to add, or which references to look at (not only when they name a library). Returns next_question (industry, then part of the page, then look and feel; up to 3 choices plus free text) and options: live galleries, building blocks and AI tools picked from FRONT ATLAS by the answers so far, each with a fixed-template reason. Call again with all answers so far after each reply. If project_path is given, local page files are read on this machine only to see which sections already exist; nothing is sent. No AI is called.',
  inputSchema: {
    type: 'object',
    properties: {
      answers: { type: 'array', description: 'All answers so far. Each is {axis, value} with a choice id from next_question ("any" to skip), or {axis, free_text} with the user\'s own words (Japanese or English).', items: { type: 'object', properties: { axis: { type: 'string', enum: ['industry', 'use', 'mood'] }, value: { type: 'string' }, free_text: { type: 'string' } }, required: ['axis'] } },
      project_path: { type: 'string', description: 'Absolute path to the site project folder (optional). Read locally only.' },
    },
  },
};

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

async function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'front-atlas', version: '0.5.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: [CONSULT, TOOL, CHECK] };
  if (method === 'tools/call') {
    if (![TOOL.name, CHECK.name, CONSULT.name].includes(params?.name)) throw Object.assign(new Error(`Unknown tool: ${params?.name}`), { code: -32602 });
    try {
      if (params.name === CONSULT.name) {
        const r = consult(await load(), params.arguments ?? {});
        return { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], ...(r.error ? { isError: true } : {}) };
      }
      if (params.name === CHECK.name) {
        const r = await checkFile(params.arguments?.path);
        return { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], ...(r.error ? { isError: true } : {}) };
      }
      const data = await load();
      const results = search(data, params.arguments ?? {});
      const { tags, split } = toTags(data, params.arguments?.query ?? '');
      // ask_user_to_choose: 2つの方向に割れる言い方（プロっぽい など）。どちらかを人に選んでもらう
      return { content: [{ type: 'text', text: JSON.stringify({ understood_as: tags, ...(split.length ? { ask_user_to_choose: split } : {}), results, note: credit(data) }, null, 1) }] };
    } catch (e) {
      return { content: [{ type: 'text', text: String(e.message ?? e) }], isError: true };
    }
  }
  if (id === undefined) return undefined; // notification
  throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
  try {
    const result = await handle(req);
    if (req.id !== undefined && result !== undefined) send({ id: req.id, result });
  } catch (e) {
    if (req.id !== undefined) send({ id: req.id, error: { code: e.code ?? -32603, message: e.message } });
  }
});
