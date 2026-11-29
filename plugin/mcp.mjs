#!/usr/bin/env node
// FRONT ATLAS MCP server (stdio). No dependencies. It only reads the public JSON at https://frontatlas.com/data/items.json.
// Minimal MCP: initialize, tools/list, tools/call, ping. Messages are newline-delimited JSON-RPC 2.0.
import readline from 'node:readline';
import { load, search, credit } from './find.mjs';

const TOOL = {
  name: 'find_frontend_resources',
  description: 'Search FRONT ATLAS, a list of front-end references checked daily for liveness: AI skills, plugins, MCP servers, UI components, libraries, motion, 3D, galleries, fonts, colors. Only items that opened on the last daily check are listed. Returns name, URL, license, install command and the FRONT ATLAS page. Descriptions are in Japanese.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to match, e.g. "carousel", "scroll animation", "dashboard"' },
      kind: { type: 'string', description: 'gallery, ui-components, library, github-repo, motion, 3d, ai-skill, plugin, mcp, ai-service, cli, color, font, asset, generator, trend-source, newsletter, media, person, list' },
      use: { type: 'string', description: 'components, library, site-whole, motion, landing, hero, dashboard, mobile, font, color, 3d, ai-make, skill, plugin, ...' },
      tech: { type: 'string', description: 'react, vue, svelte, tailwind, html-css, shadcn, solid, astro, web-components' },
      ai: { type: 'string', description: 'claude, chatgpt, gemini, cursor, copilot, grok, agent-skills' },
      permissive: { type: 'boolean', description: 'Only items with a permissive open-source license recorded (MIT, Apache-2.0, BSD, ISC, MPL-2.0, CC0, Zlib, Unlicense)' },
      limit: { type: 'number', description: '1-50, default 10' },
    },
  },
};

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

async function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'front-atlas', version: '0.1.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: [TOOL] };
  if (method === 'tools/call') {
    if (params?.name !== TOOL.name) throw Object.assign(new Error(`Unknown tool: ${params?.name}`), { code: -32602 });
    try {
      const data = await load();
      const results = search(data, params.arguments ?? {});
      return { content: [{ type: 'text', text: JSON.stringify({ results, note: credit(data) }, null, 1) }] };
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
