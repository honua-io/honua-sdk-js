const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {setTimeout: delay} = require('node:timers/promises');

test('publisher credential follows the service catalog and the registered source only', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-gateway-'));
  t.after(() => fs.rm(folder, {recursive: true, force: true}));
  const keyFile = path.join(folder, 'key');
  const portFile = path.join(folder, 'port');
  await fs.writeFile(keyFile, 'synthetic-test-publisher', {mode: 0o600});
  const upstream = http.createServer((req, res) => {
    if (req.url === '/disconnect') return req.socket.destroy();
    res.end(JSON.stringify(req.headers['x-api-key'] === 'synthetic-test-publisher'));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  const child = spawn(process.execPath, [path.resolve(__dirname, '../seat-gateway.cjs')], {
    env: {UPSTREAM: 'http://127.0.0.1:' + upstream.address().port, PUBLISHER_CONNECTION: 'survey',
      PUBLISHER_SERVICE: 'field_surveys', PUBLISHER_KEY_FILE: keyFile, HONUA_SEAT_LISTEN_FILE: portFile},
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let records = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { records += chunk; });
  const closed = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null) child.kill(); await closed; });
  let port;
  const deadline = Date.now() + 5000;
  while (!port && child.exitCode === null && Date.now() < deadline) {
    port = await fs.readFile(portFile, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!port) await delay(20);
  }
  assert.match(port || '', /^\d+$/);
  for (const [method, route, credential, forwarded] of [
    ['GET', '/api/v1/admin/connections', true, true],
    ['GET', '/api/v1/admin/connections/', true, true],
    ['GET', '/api/v1/admin/connections//', true, false],
    ['GET', '/api/v1/admin/connections/survey/layers/', true, true],
    ['GET', '/api/v1/admin/services/', true, true],
    ['GET', '/api/v1/admin/services', true, true],
    ['GET', '/api/v1/admin/services/field_surveys/settings', true, true],
    ['GET', '/api/v1/admin/services/other/settings', true, false],
    ['PUT', '/api/v1/admin/services/field_surveys/settings', true, false],
    ['POST', '/api/v1/admin/connections/survey/layers', true, true],
    ['POST', '/api/v1/admin/connections/survey/layers/', true, true],
    ['POST', '/api/v1/admin/connections/other/layers/', true, false],
    ['POST', '/api/v1/admin/connections/other/layers', true, false],
    ['POST', '/api/v1/admin/services/', true, false],
    ['GET', '/api/v1/admin/services/', false, false],
    ['GET', '/rest/services/field_surveys/FeatureServer', true, false],
  ]) {
    const headers = credential ? {'x-api-key': 'local-publisher'} : {};
    const response = await fetch('http://127.0.0.1:' + port + route, {method, headers});
    assert.equal(await response.json(), forwarded, method + ' ' + route);
  }
  const failed = await fetch('http://127.0.0.1:' + port + '/disconnect', {method: 'DELETE'});
  assert.equal(failed.status, 502);
  const drained = once(child.stdout, 'end');
  child.kill();
  await drained;
  const rows = records.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.filter(row => row.publisherWriteAudit === 1).length, 1);
  assert.deepEqual(rows.filter(row => row.event === 'write_attempt').map(row => row.method),
    ['PUT', 'POST', 'POST', 'POST', 'POST', 'POST', 'DELETE']);
});
