// Minimal MCP stdio server for the real-machine stdio probe (spec 20261209-110300).
// Speaks JSON-lines on stdin/stdout: initialize + tools/list with one tool.
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'probe-stdio', version: '1.0.0' } },
    }) + '\n');
    return;
  }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      result: { tools: [{ name: 'echo', description: 'echo one line back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] },
    }) + '\n');
    return;
  }
});
process.on('SIGTERM', () => process.exit(0));
