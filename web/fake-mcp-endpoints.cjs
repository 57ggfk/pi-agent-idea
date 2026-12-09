// Temporary fake MCP HTTP endpoints for the deep-test AMBIGUOUS cases.
// Port 17501: answers every POST with 401 (auth classification).
// Port 17502: answers every POST with a JSON body that is not a valid
// MCP/JSON-RPC response (format classification).
// Started by the deep-test probe, killed when it exits.
const http = require('http');

const server401 = http.createServer((req, res) => {
  res.writeHead(401, { 'WWW-Authenticate': 'Bearer realm="mcp"' });
  res.end('unauthorized');
});
server401.listen(17501, '127.0.0.1');

const serverBad = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ not_a_mcp_response: true, hello: 'world' }));
});
serverBad.listen(17502, '127.0.0.1');

const shutdown = () => { server401.close(); serverBad.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
console.log('fake endpoints up: 17501=401, 17502=bad-json');
