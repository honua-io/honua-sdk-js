// This service is the only peer on a seat's internal Docker network.
const http = require('node:http');
const net = require('node:net');
const {readFileSync} = require('node:fs');
const mcpKey = process.env.MCP_KEY_FILE ? readFileSync(process.env.MCP_KEY_FILE, 'utf8').trim() : null;
const allowed = new Set(['chatgpt.com:443', 'auth.openai.com:443', 'api.openai.com:443']);
const gateway = http.createServer((req, res) => {
  if (!req.url.startsWith('/') || req.url.startsWith('//')) {
    res.writeHead(403).end();
    return;
  }
  const headers = {...req.headers, host: new URL(process.env.UPSTREAM).host};
  delete headers.authorization;
  delete headers.cookie;
  delete headers['proxy-authorization'];
  delete headers['x-api-key'];
  if (mcpKey && req.url.split('?', 1)[0] === '/mcp') headers['x-api-key'] = mcpKey;
  const outgoing = http.request(new URL(process.env.UPSTREAM), {
    path: req.url, method: req.method, headers,
  }, incoming => {
    res.writeHead(incoming.statusCode, incoming.headers);
    console.log(JSON.stringify({method: req.method, url: req.url, status: incoming.statusCode}));
    incoming.pipe(res);
  });
  outgoing.on('error', () => res.writeHead(502).end());
  req.pipe(outgoing);
});
gateway.on('connect', (request, downstream, head) => {
  console.error(JSON.stringify({connect: request.url}));
  if (!allowed.has(request.url)) return downstream.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  const upstream = net.connect(443, request.url.split(':')[0], () => {
    downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(downstream).pipe(upstream);
  });
  upstream.on('error', () => downstream.destroy());
  downstream.on('error', () => upstream.destroy());
});
gateway.listen(38480, '0.0.0.0');
