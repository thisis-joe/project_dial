const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { normalizeSourceConfig, readSource } = require('../src/main/sources.cjs');

async function serve(t, handler) {
  const server = createServer((req, res) => {
    handler(new URL(req.url, 'http://localhost'), res, req);
  });
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function sendPrometheus(res, result, resultType = 'vector') {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ status: 'success', data: { resultType, result } }));
}

const time = 1_780_000_000;

function sample(labels, number) {
  return { metric: labels, value: [time + 30, String(number)] };
}

test('source configuration cannot persist embedded credentials or unrelated fields', () => {
  assert.deepEqual(normalizeSourceConfig('prometheus', {
    url: ' http://localhost:9090/ops/ ',
    job: ' node ',
    unrelated: 'discarded',
  }), { url: 'http://localhost:9090/ops/', job: 'node' });
  for (const url of ['file:///etc/passwd', 'https://alice:token@example.org', 'https://example.org?token=x']) {
    assert.throws(() => normalizeSourceConfig('openapi', { url }), /URL/);
  }
  assert.throws(() => normalizeSourceConfig('http', { url: 'http://localhost', routeLabel: 'le' }), /라벨/);
});

test('OpenAPI discovers methods from YAML without reading unrelated document fields', async (t) => {
  const url = await serve(t, (request, res) => {
    if (request.pathname !== '/spec.yaml') {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/yaml');
    res.end(`openapi: 3.1.0
paths:
  /orders/{id}:
    get: {}
    delete: {}
    summary: private-text
    parameters: []
  /health:
    head: {}
  /outside:
    $ref: https://example.org/spec#/paths/another
`);
  });
  const spec = `${url}/spec.yaml`;
  assert.deepEqual((await readSource('openapi', { url: spec }, 'hour')).routes, [
    { method: 'HEAD', path: '/health' },
    { method: 'DELETE', path: '/orders/{id}' },
    { method: 'GET', path: '/orders/{id}' },
  ]);
});

test('Prometheus keeps host identity and original timestamps, and distinguishes permission from missing scope', async (t) => {
  let status = 'ok';
  const url = await serve(t, (request, res) => {
    if (status === 'permission') {
      res.writeHead(403).end('private upstream diagnostic');
      return;
    }
    const query = request.searchParams.get('query') ?? '';
    assert.match(query, /job="node",instance="node:9100"/);
    if (status === 'empty') {
      sendPrometheus(res, []);
      return;
    }
    const target = { job: 'node', instance: 'node:9100' };
    if (request.pathname === '/prom/api/v1/query_range') {
      const end = Number(request.searchParams.get('end'));
      assert.equal(request.searchParams.get('step'), '60');
      sendPrometheus(res, [{ metric: { ...target, dial_measure: 'cpu' }, values: [[end, '40']] }], 'matrix');
      return;
    }
    assert.equal(request.pathname, '/prom/api/v1/query');
    sendPrometheus(res, [
      sample({ ...target, dial_measure: 'cpu' }, 40),
      sample({ ...target, dial_measure: 'total' }, 8000),
      sample({ ...target, dial_measure: 'available' }, 5000),
      sample({ ...target, dial_measure: 'cpu_time' }, time + 2),
      sample({ ...target, dial_measure: 'total_time' }, time),
      sample({ ...target, dial_measure: 'available_time' }, time + 1),
    ]);
  });
  const config = { url: `${url}/prom`, job: 'node', instance: 'node:9100' };
  const result = await readSource('prometheus', config, 'hour');
  assert.deepEqual(result.hosts.map(({ trend, ...host }) => host), [{
    instance: 'node:9100',
    job: 'node',
    cpuPercent: 40,
    memory: { totalBytes: 8000, usedBytes: 3000, percent: 37.5 },
    observedAt: new Date(time * 1000).toISOString(),
  }]);
  const trend = result.hosts[0].trend;
  assert.equal(trend.length, 61);
  assert.equal(trend.at(-2).cpuPercent, null);
  assert.equal(trend.at(-1).cpuPercent, 40);
  status = 'permission';
  await assert.rejects(readSource('prometheus', config, 'hour'), /권한.*403/);
  status = 'empty';
  await assert.rejects(readSource('prometheus', config, 'hour'), /범위에.*지표/);
});

test('HTTP distinguishes measured zero, counts without buckets, and same-time histogram baselines', async (t) => {
  const metric = (path, measure, upper) => ({
    method: 'GET', route: path, dial_measure: measure, ...(upper && { le: upper }),
  });
  const url = await serve(t, (request, res) => {
    assert.match(request.searchParams.get('query'), /increase\(http_request_duration_seconds_bucket\{job="api"\}\[1h\]\)/);
    if (request.pathname.endsWith('/query_range')) {
      const start = Number(request.searchParams.get('start'));
      const end = Number(request.searchParams.get('end'));
      assert.equal(end - start, 6 * 86_400);
      assert.equal(request.searchParams.get('step'), '86400');
      sendPrometheus(res, [['0.1', '100'], ['0.3', '100'], ['+Inf', '100']].map(([upper, count]) => ({
        metric: metric('/orders/{id}', 'bucket', upper),
        values: [[start, count], [end, count]],
      })), 'matrix');
      return;
    }
    sendPrometheus(res, [
      sample(metric('/orders/{id}', 'count'), 100),
      sample(metric('/orders/{id}', 'bucket', '0.1'), 90),
      sample(metric('/orders/{id}', 'bucket', '0.3'), 100),
      sample(metric('/orders/{id}', 'bucket', '+Inf'), 100),
      sample(metric('/count-only', 'count'), 12),
      sample(metric('/idle', 'count'), 0),
      sample(metric('/idle', 'bucket', '0.1'), 0),
      sample(metric('/idle', 'bucket', '+Inf'), 0),
      sample(metric('/orders/12345', 'count'), 999),
    ]);
  });
  const result = await readSource('http', { url, job: 'api' }, 'hour');
  assert.deepEqual(result.routes, [
    { method: 'GET', path: '/count-only', count: 12, p95Ms: null, samples: null, baselineP95Ms: null, baselineSamples: null, latencyMeasured: false },
    { method: 'GET', path: '/idle', count: 0, p95Ms: null, samples: 0, baselineP95Ms: null, baselineSamples: null, latencyMeasured: true },
    { method: 'GET', path: '/orders/{id}', count: 100, p95Ms: 200, samples: 100, baselineP95Ms: 95, baselineSamples: 200, latencyMeasured: true },
  ]);
});
