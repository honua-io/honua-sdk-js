// This service is the only peer on a seat's internal Docker network.
const http = require('node:http');
const net = require('node:net');
const {createHash} = require('node:crypto');
const {readFileSync, writeFileSync} = require('node:fs');
const mcpKey = process.env.MCP_KEY_FILE ? readFileSync(process.env.MCP_KEY_FILE, 'utf8').trim() : null;
const processKey = process.env.PROCESS_KEY_FILE ? readFileSync(process.env.PROCESS_KEY_FILE, 'utf8').trim() : null;
const processRoute = /^\/ogc\/processes(?:\/(?:conformance|processes(?:\/[a-zA-Z0-9._-]+(?:\/execution)?)?|jobs\/[a-zA-Z0-9_-]+(?:\/results)?))?$/;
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
  const path = req.url.split('?', 1)[0];
  if (mcpKey && path === '/mcp') headers['x-api-key'] = mcpKey;
  const processPath = processKey && processRoute.test(path) && !path.split('/').some(p => p === '..' || p === '.');
  if (processPath) {
    headers['x-api-key'] = processKey;
    headers['accept-encoding'] = 'identity';
  }
  const outgoing = http.request(new URL(process.env.UPSTREAM), {
    path: req.url, method: req.method, headers,
  }, incoming => {
    res.writeHead(incoming.statusCode, incoming.headers);
    const row = {method: req.method, url: req.url, path, status: incoming.statusCode};
    if (processPath && req.method === 'POST' && path.endsWith('/execution') && row.status >= 200 && row.status < 300) {
      const chunks = [];
      let bytes = 0;
      incoming.on('data', chunk => {
        bytes += chunk.length;
        if (bytes <= 32768) chunks.push(chunk);
      });
      incoming.on('end', () => {
        let id;
        if (bytes <= 32768) {
          try { id = JSON.parse(Buffer.concat(chunks)).jobID; } catch {}
        }
        id ??= incoming.headers.location?.match(/\/jobs\/([\w-]+)(?:\?.*)?$/)?.[1];
        if (typeof id === 'string' && /^[\w-]+$/.test(id)) row.jobId = id;
        console.log(JSON.stringify(row));
      });
    } else if (processPath && req.method === 'GET' && path.endsWith('/results') && row.status === 200) {
      const hash = createHash('sha256');
      incoming.on('data', chunk => hash.update(chunk));
      incoming.on('end', () => console.log(JSON.stringify({...row, responseSha256: hash.digest('hex')})));
    } else {
      console.log(JSON.stringify(row));
    }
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
const portFile = process.env.HONUA_SEAT_LISTEN_FILE;
if (portFile) {
  gateway.listen(0, '127.0.0.1', () => {
    writeFileSync(portFile, String(gateway.address().port), {flag: 'wx', mode: 0o600});
  });
} else {
  gateway.listen(38480, '0.0.0.0');
}
