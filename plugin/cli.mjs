#!/usr/bin/env node
// npx frontatlas <check|find|mcp> ... を、それぞれの道具へそのまま渡す（各道具は自分が直接呼ばれたときだけ動く）
import { fileURLToPath } from 'node:url';
const tools = { check: 'check.mjs', find: 'find.mjs', mcp: 'mcp.mjs' };
const [cmd, ...rest] = process.argv.slice(2);
if (!tools[cmd]) {
  console.error(`Usage:
  npx frontatlas check [path/to/package.json]   dead, archived or relicensed dependencies, with live alternatives
  npx frontatlas find "carousel" [--tech react] [--permissive] [--limit 5]
  npx frontatlas mcp                            MCP server (stdio)`);
  process.exit(cmd && cmd !== '--help' && cmd !== '-h' ? 1 : 0);
}
const file = fileURLToPath(new URL(tools[cmd], import.meta.url));
process.argv = [process.argv[0], file, ...rest];
await import(file);
