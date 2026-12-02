const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { _electron: electron } = require('playwright');

const workspace = resolve(__dirname, '..');
const appTimeout = 8000;
const repository = 'org-operations';

async function launch(profile) {
  const app = await electron.launch({
    args: [workspace],
    env: { ...process.env, PROJECT_DIAL_USER_DATA: profile.path },
  });
  profile.apps.add(app);
  const page = await app.firstWindow();
  page.setDefaultTimeout(appTimeout);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return {
    app, page, errors,
    async close() {
      await app.close();
      profile.apps.delete(app);
    }
  };
}

async function sandbox(t) {
  const path = await mkdtemp(join(tmpdir(), 'project-dial-desktop-'));
  const apps = new Set();
  t.after(async () => {
    await Promise.all([...apps].map(app => app.close()));
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { path, apps };
}

function json(response, body, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function vector(items) {
  const now = Date.now() / 1000;
  return {
    status: 'success',
    data: {
      resultType: 'vector',
      result: items.map(([metric, value]) => ({
        metric,
        value: [now, String(value)],
      })),
    },
  };
}

function apiSamples(url) {
  const metric = (route, measure, upper) => ({
    method: 'GET', route, dial_measure: measure, ...(upper && { le: upper }),
  });
  if (url.pathname.endsWith('/query_range')) {
    const start = Number(url.searchParams.get('start'));
    const end = Number(url.searchParams.get('end'));
    return {
      status: 'success',
      data: {
        resultType: 'matrix',
        result: ['0.1', '0.3', '+Inf'].map(upper => ({
          metric: metric('/orders', 'bucket', upper),
          values: [[start, '40'], [end, '40']],
        })),
      },
    };
  }
  return vector([
    [metric('/orders', 'count'), 40],
    [metric('/orders', 'bucket', '0.1'), 20],
    [metric('/orders', 'bucket', '0.3'), 40],
    [metric('/orders', 'bucket', '+Inf'), 40],
    [metric('/empty', 'count'), 0],
    [metric('/empty', 'bucket', '0.1'), 0],
    [metric('/empty', 'bucket', '+Inf'), 0],
  ]);
}

function hostSamples(url) {
  const host = { instance: 'acceptance-host', job: 'acceptance' };
  const now = Date.now() / 1000;
  const measures = {
    cpu: 40, total: 8 * 1024 ** 3, available: 5 * 1024 ** 3,
    cpu_time: now, total_time: now, available_time: now,
  };
  if (url.pathname.endsWith('/query_range')) {
    const points = [Number(url.searchParams.get('start')), Number(url.searchParams.get('end'))];
    return {
      status: 'success',
      data: {
        resultType: 'matrix',
        result: ['cpu', 'total', 'available'].map(measure => ({
          metric: { ...host, dial_measure: measure },
          values: points.map(time => [time, String(measures[measure])]),
        })),
      },
    };
  }
  return vector(Object.entries(measures).map(([measure, value]) => [{ ...host, dial_measure: measure }, value]));
}

async function localSources(t, httpReply = (url, response) => json(response, apiSamples(url))) {
  const upstream = process.env.PROJECT_DIAL_TEST_PROMETHEUS_URL;
  let offline = false;
  let hostEvaluationTime;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/fleet/')) {
      const samples = [
        ['a-ram', 'total', 1000], ['a-ram', 'available', 100],
        ['middle', 'cpu', 10], ['middle', 'total', 1000], ['middle', 'available', 900],
        ['z-cpu', 'cpu', 99],
      ];
      json(response, url.pathname.endsWith('/query_range') ? { status: 'success', data: { resultType: 'matrix', result: [] } }
        : vector(samples.map(([instance, dial_measure, value]) => [{ job: 'node', instance, dial_measure }, value])));
      return;
    }
    if (url.pathname === '/openapi.json') {
      json(response, {
        openapi: '3.1.0',
        info: { title: 'Acceptance API', version: '1' },
        paths: {
          '/orders': { get: { responses: {} } },
          '/empty': { get: { responses: {} } },
          '/unmeasured': { post: { responses: {} } },
        },
      });
      return;
    }
    if (url.pathname.startsWith('/http/')) {
      httpReply(url, response);
      return;
    }
    if (!url.pathname.startsWith('/host/')) {
      json(response, {}, 404);
      return;
    }
    if (offline) {
      json(response, { status: 'error', error: 'controlled outage' }, 503);
      return;
    }
    if (!upstream) {
      json(response, hostSamples(url));
      return;
    }
    try {
      if (url.pathname.endsWith('/query')) hostEvaluationTime = url.searchParams.get('time');
      const target = new URL(url.pathname.slice('/host'.length) + url.search, upstream);
      const result = await fetch(target, { signal: AbortSignal.timeout(3000) });
      json(response, await result.json(), result.status);
    } catch {
      json(response, { status: 'error', error: 'local upstream unavailable' }, 502);
    }
  });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  t.after(() => new Promise((done, fail) => {
    server.close(error => error ? fail(error) : done());
    server.closeAllConnections();
  }));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    setOffline(value) { offline = value; },
    get hostEvaluationTime() { return hostEvaluationTime; },
  };
}

const card = (page, id) => page.locator(`[data-card="${id}"]`);
const detail = (page, id) => page.locator(`dialog[data-detail="${id}"]`);
const select = (page, id) => page.getByTestId(`card-select-${id}`);
const toggleLayout = page => page.locator('[data-action="toggle-layout"]');
const cardOrder = page => page.locator('[data-card]').evaluateAll(cards => cards.map(item => item.dataset.card));

async function openRepositoryForm(page, repo) {
  await page.getByTestId('add-repo').click();
  await page.getByTestId('repo-input').fill(repo);
  await page.getByTestId('repo-next').click();
}

async function expectVisible(locator) {
  await locator.waitFor({ state: 'visible' });
}

async function expectText(locator, pattern) {
  await locator.filter({ hasText: pattern }).first().waitFor({ state: 'visible' });
}

async function waitForRefresh(page) {
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="refresh"]')?.getAttribute('aria-busy') === 'false');
}

async function screenshot(page, filename) {
  const root = process.env.PROJECT_DIAL_TEST_ARTIFACTS;
  if (!root) return;
  await mkdir(root, { recursive: true });
  await page.screenshot({ path: join(root, filename), animations: 'disabled' });
}

async function rawPrometheus(query, time) {
  const root = process.env.PROJECT_DIAL_TEST_PROMETHEUS_URL;
  const target = new URL('/api/v1/query', root);
  target.searchParams.set('query', query);
  target.searchParams.set('time', time);
  const response = await fetch(target, { signal: AbortSignal.timeout(3000) });
  assert.equal(response.status, 200);
  const { status, data } = await response.json();
  assert.equal(status, 'success');
  assert.equal(data.result.length, 1);
  return Number(data.result[0].value[1]);
}

async function checkRawHost(t, time) {
  const root = process.env.PROJECT_DIAL_TEST_PROMETHEUS_URL;
  if (!root) return;
  assert.ok(Number(time) > 0);
  const scope = 'job="acceptance",instance="acceptance-host"';
  const [cpu, total, available] = await Promise.all([
    rawPrometheus(`100 * (1 - avg by (job, instance) (rate(node_cpu_seconds_total{mode="idle",${scope}}[5m])))`, time),
    rawPrometheus(`node_memory_MemTotal_bytes{${scope}}`, time),
    rawPrometheus(`node_memory_MemAvailable_bytes{${scope}}`, time),
  ]);
  assert.ok(Math.abs(cpu - 40) < 1.5, `raw CPU was ${cpu}; let the fixture accumulate a full rate window`);
  assert.equal(total, 8589934592);
  assert.equal(available, 5368709120);
  t.diagnostic(`Prometheus evaluation ${new Date(Number(time) * 1000).toISOString()}, CPU ${cpu.toFixed(2)}%, RAM total ${total}, available ${available}, used ${total - available} bytes (37.5%)`);
}

test('rechecking first-connection suggestions respects deselection and removed sources', async t => {
  const sources = await localSources(t);
  const { page } = await launch(await sandbox(t));
  await openRepositoryForm(page, 'first-connection');
  await page.getByTestId('http-url').fill(sources.origin + '/http');
  await page.getByTestId('openapi-url').fill(sources.origin + '/openapi.json');
  await page.getByTestId('sources-check').click();
  await select(page, 'routes').uncheck();
  await page.getByRole('button', { name: '연결 수정' }).click();
  await page.getByTestId('http-url').fill('');
  await page.getByTestId('sources-check').click();
  await expectVisible(select(page, 'routes'));
  assert.equal(await page.locator('#setup input:checked').count(), 0);
  await page.getByTestId('save-repo').click();
  await expectText(page.locator('#dashboard'), '표시할 카드가 없습니다');

  for (const url of ['', sources.origin + '/openapi.json']) {
    await page.getByTestId('settings').click();
    await page.getByTestId('openapi-url').fill(url);
    await page.getByTestId('sources-check').click();
    await expectVisible(select(page, 'routes'));
    assert.equal(await select(page, 'routes').isChecked(), false);
    await page.getByTestId('save-repo').click();
  }
});

test('shows the highest CPU and RAM with their respective hosts', async t => {
  const sources = await localSources(t);
  const { page } = await launch(await sandbox(t));
  await openRepositoryForm(page, 'fleet');
  await page.getByTestId('prometheus-url').fill(sources.origin + '/fleet');
  await page.getByTestId('sources-check').click();
  await page.getByTestId('save-repo').click();
  const host = card(page, 'host');
  const stats = host.locator('.dial-stat');
  await expectText(stats, /99%.*CPU.*z-cpu/s);
  await expectText(stats, /90%.*메모리.*a-ram/s);
  await host.locator('h3 button').click();
  await expectText(detail(page, 'host'), /a-ram.*z-cpu/s);
});

test('registers an empty repository, discovers real card capabilities, and restores choices', { timeout: 90_000 }, async t => {
  const sources = await localSources(t);
  const profile = await sandbox(t);
  let { close, page, errors } = await launch(profile);

  await openRepositoryForm(page, `https://example.test/me/${repository}.git`);
  await page.getByTestId('sources-skip').click();
  await expectText(page.getByTestId('repo-select'), repository);
  assert.equal(await page.locator('[data-card]').count(), 0);

  await page.getByTestId('settings').click();
  const httpHelp = await page.getByTestId('http-url').getAttribute('aria-describedby');
  await expectText(page.locator('#' + httpHelp), /필터를 비우면 이 Prometheus 전체.*메서드와 경로가 같은 요청을 합산.*job 또는 instance/);
  await page.getByTestId('openapi-url').fill(`${sources.origin}/openapi.json`);
  await page.getByTestId('sources-check').click();
  await expectVisible(select(page, 'routes'));
  assert.equal(await select(page, 'routes').isEnabled(), true);
  assert.equal(await select(page, 'latency').isEnabled(), false);
  assert.equal(await select(page, 'traffic').isEnabled(), false);
  const storeOnly = page.getByRole('group', {name: 'store-platform 예시에서만 제공', exact: true});
  await expectVisible(storeOnly);
  assert.equal(await storeOnly.getByRole('checkbox', { disabled: true }).count(), 2);
  assert.equal(await select(page, 'routes').isChecked(), true);
  await select(page, 'routes').uncheck();
  await page.getByRole('button', { name: '연결 수정' }).click();
  await page.getByTestId('sources-check').click();
  await expectVisible(select(page, 'routes'));
  assert.equal(await select(page, 'routes').isChecked(), false);
  await select(page, 'routes').check();
  await page.getByTestId('save-repo').click();

  await expectVisible(card(page, 'routes'));
  await card(page, 'routes').locator('[data-action="detail"]').first().click();
  await expectText(detail(page, 'routes'), /POST\s*\/unmeasured/);
  await page.keyboard.press('Escape');

  await page.getByTestId('settings').click();
  await page.getByTestId('http-url').fill(`${sources.origin}/http`);
  await page.getByTestId('prometheus-url').fill(`${sources.origin}/host`);
  await page.locator('summary').filter({ hasText: '서버 필터' }).click();
  await page.getByTestId('prometheus-job').fill('acceptance');
  await page.getByTestId('prometheus-instance').fill('acceptance-host');
  await page.getByTestId('sources-check').click();
  for (const id of ['latency', 'traffic', 'host']) {
    assert.equal(await select(page, id).isChecked(), false);
    await select(page, id).check();
  }
  await page.getByTestId('save-repo').click();

  const host = card(page, 'host');
  await expectText(host, 'acceptance-host');
  const scope = page.getByText('API 요청 집계 범위 · 연결한 Prometheus 전체', { exact: true });
  await expectVisible(scope);
  assert.equal(await scope.count(), 1);
  assert.equal(await host.locator('[data-action="detail"]').count(), 1);
  await expectVisible(host.getByRole('button', { name: '서버 자원 상세', exact: true }));
  await expectText(host, /37[.,]5\s*%/);
  await expectText(host, /\b(?:39[.,]\d+|40(?:[.,]\d+)?|41[.,]\d+)\s*%/);
  await checkRawHost(t, sources.hostEvaluationTime);
  await host.locator('[data-action="detail"]').first().click();
  const hostDetail = detail(page, 'host');
  await expectVisible(hostDetail.locator('.dial-chart').first());
  await page.keyboard.press('Escape');

  sources.setOffline(true);
  const refresh = page.getByTestId('refresh');
  await refresh.click();
  await expectText(page.locator('#workspace-status'), /503.*마지막 성공/s);
  await expectText(host.locator('.dial-source-error'), '조회 실패 · 이전 값 표시');
  await expectText(host, /37[.,]5\s*%/);
  await expectVisible(card(page, 'traffic'));
  await page.getByTestId('global-day').click();
  await waitForRefresh(page);
  await expectText(page.locator('#workspace-status'), /503.*마지막 성공/s);
  await expectText(host.locator('.dial-source-error'), '조회 실패 · 이전 값 표시');
  await expectText(host, /37[.,]5\s*%/);
  await host.locator('[data-action="detail"]').first().click();
  await expectVisible(hostDetail);
  await expectText(hostDetail.getByRole('status'), '503');
  await expectText(hostDetail, '마지막 조회 성공');
  assert.equal(await hostDetail.locator('.dial-chart').count(), 0);
  await page.keyboard.press('Escape');
  await page.getByTestId('global-hour').click();
  await waitForRefresh(page);
  await expectText(page.locator('#workspace-status'), /503.*마지막 성공/s);
  await expectText(host.locator('.dial-source-error'), '조회 실패 · 이전 값 표시');

  sources.setOffline(false);
  await refresh.click();
  await waitForRefresh(page);
  await host.locator('.dial-source-error').waitFor({ state: 'hidden' });
  await expectText(host, /37[.,]5\s*%/);
  await screenshot(page, 'desktop-overview.png');

  const latency = card(page, 'latency');
  await latency.locator('[data-action="detail"]').first().click();
  const apiDetail = detail(page, 'latency');
  await expectText(apiDetail, '최근 1시간 · API 요청 집계 범위 · 연결한 Prometheus 전체');
  await expectText(apiDetail, /GET\s*\/orders/);
  await expectText(apiDetail, /\b280\s*ms/);
  await expectText(apiDetail.locator('li').filter({ hasText: '/empty' }), '측정된 요청 0건');
  await expectText(apiDetail.locator('li').filter({ hasText: '/unmeasured' }), '응답시간 측정값 없음');
  const pin = apiDetail.locator('[data-action="pin"][data-id="GET /orders"]');
  await pin.click();
  await expectText(apiDetail.locator('.dial-rank').filter({ hasText: '고정한 경로' }), /GET\s*\/orders/);
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');

  assert.deepEqual(await cardOrder(page), ['routes', 'latency', 'traffic', 'host']);
  await toggleLayout(page).click();
  await page.locator('[data-action="drag"][data-id="traffic"]').press('ArrowUp');
  assert.deepEqual(await cardOrder(page), ['routes', 'traffic', 'latency', 'host']);
  await page.locator('[data-action="drag"][data-id="latency"]').dragTo(
    page.locator('li[data-order-card="routes"]'),
    { targetPosition: { x: 12, y: 5 } },
  );
  assert.deepEqual(await cardOrder(page), ['latency', 'routes', 'traffic', 'host']);
  await page.locator('[data-action="hide"][data-id="host"]').click();
  await toggleLayout(page).click();
  await host.waitFor({ state: 'hidden' });

  await page.getByTestId('env-select').selectOption('Staging');
  await host.waitFor({ state: 'hidden' });
  assert.deepEqual(await cardOrder(page), []);
  await page.getByTestId('env-select').selectOption('Production');
  assert.deepEqual(await cardOrder(page), ['latency', 'routes', 'traffic']);

  await openRepositoryForm(page, 'temporary-side-project');
  await page.getByTestId('sources-skip').click();
  assert.equal(await page.locator('[data-card]').count(), 0);
  await page.getByTestId('repo-select').getByRole('button', { name: repository, exact: true }).click();
  await expectVisible(card(page, 'latency'));
  assert.deepEqual(await cardOrder(page), ['latency', 'routes', 'traffic']);
  await host.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);

  await close();
  ({ page, errors } = await launch(profile));
  // Depending on the last selected repository, the same name can already be active.
  await page.getByTestId('repo-select').getByRole('button', { name: repository, exact: true }).click();
  await expectVisible(card(page, 'latency'));
  await card(page, 'host').waitFor({ state: 'hidden' });
  await card(page, 'latency').locator('[data-action="detail"]').first().click();
  await expectText(detail(page, 'latency').locator('.dial-rank').filter({ hasText: '고정한 경로' }), /GET\s*\/orders/);
  await page.keyboard.press('Escape');
  await toggleLayout(page).click();
  await page.locator('[data-action="restore"][data-id="host"]').click();
  await toggleLayout(page).click();
  assert.deepEqual(await cardOrder(page), ['latency', 'routes', 'traffic', 'host']);
  await expectText(card(page, 'host'), /37[.,]5\s*%/);
  assert.deepEqual(errors, []);
});

test('keeps missing pins actionable and explains empty latency rankings', async t => {
  let route = '/orders';
  let baseline = 'higher';
  let current = 'complete';
  const sources = await localSources(t, (url, response) => {
    if (current === 'offline') return json(response, {}, 503);
    const body = apiSamples(url);
    if (url.pathname.endsWith('/query_range')) {
      if (baseline === 'offline') return json(response, {}, 503);
      if (baseline === 'empty') body.data.result = [];
      for (const row of body.data.result) {
        if (row.metric.le === '0.1') row.values = row.values.map(([time]) => [time, '0']);
      }
    }
    if (current === 'empty') body.data.result = body.data.result.filter(row => row.metric.route === '/empty');
    if (current === 'counts') body.data.result = body.data.result.filter(row => row.metric.dial_measure === 'count');
    for (const row of body.data.result) if (row.metric.route === '/orders') row.metric.route = route;
    json(response, body);
  });
  const { page } = await launch(await sandbox(t));
  await openRepositoryForm(page, 'latency');
  await page.getByTestId('http-url').fill(sources.origin + '/http');
  await page.getByTestId('sources-check').click();
  await page.getByTestId('save-repo').click();
  const latency = card(page, 'latency');
  await expectText(latency, '비교 가능한 경로 중 느려진 곳이 없습니다.');
  await latency.locator('h3 button').click();
  await page.getByRole('button', { name: 'GET /orders 고정', exact: true }).click();
  await page.keyboard.press('Escape');

  current = 'offline';
  await page.getByTestId('global-day').click();
  await expectText(page.locator('#workspace-status'), '503');
  await expectText(latency.locator('.dial-source-error'), '조회 실패');
  await expectText(latency, /GET.*\/orders.*이 기간의 경로 기록을 확인할 수 없음/s);
  current = 'complete';
  await page.getByTestId('global-hour').click();
  await waitForRefresh(page);
  baseline = 'empty';
  await page.getByTestId('refresh').click();
  await expectText(latency, '지난 7일 같은 시간대에도 경로당 측정된 요청이 20건 이상 필요합니다.');
  baseline = 'offline';
  route = '/invoices';
  await page.getByTestId('refresh').click();
  await expectText(latency, /지난 7일 응답시간을 불러오지 못했습니다.*503/);
  await expectText(latency, /고정한 경로.*GET.*\/orders.*이번 조회 결과에 없는 경로/s);
  await latency.locator('h3 button').click();
  await detail(page, 'latency').getByRole('button', { name: 'GET /orders 고정 해제', exact: true }).click();
  assert.equal(await detail(page, 'latency').getByText('/orders', { exact: true }).count(), 0);
  assert.equal(await detail(page, 'latency').evaluate(el => el.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  baseline = 'empty';
  current = 'empty';
  await page.getByTestId('refresh').click();
  const lowSamples = latency.getByText('순위를 보려면 경로당 측정된 요청이 20건 이상 필요합니다.', { exact: true });
  await expectVisible(lowSamples);
  assert.equal(await lowSamples.count(), 1);
  current = 'counts';
  await page.getByTestId('refresh').click();
  await expectText(latency, '응답시간 측정값이 없습니다. Prometheus의 응답시간 히스토그램을 확인하세요.');
});

async function waitForFullscreen(app, value) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen()) === value) return;
    await delay(100);
  }
  assert.fail(`native fullscreen did not turn ${value ? 'on' : 'off'}`);
}

test('preserves expanded latency rankings and keyboard focus across refreshes', async t => {
  let includeSecond = true;
  const sources = await localSources(t, (url, response) => {
    const body = apiSamples(url);
    if (includeSecond) {
      const other = body.data.result.filter(row => row.metric.route === '/orders')
        .map(row => ({ ...row, metric: { ...row.metric, route: '/items' } }));
      body.data.result.push(...other);
    }
    json(response, body);
  });
  const { page } = await launch(await sandbox(t));
  await page.clock.install();
  await page.reload();
  await openRepositoryForm(page, 'rankings');
  await page.getByTestId('http-url').fill(sources.origin + '/http');
  await page.getByTestId('sources-check').click();
  await page.getByTestId('save-repo').click();
  await page.locator('#setup').waitFor({ state: 'hidden' });
  const latency = card(page, 'latency');
  const summary = latency.locator('summary').filter({ hasText: '현재 응답이 느린 경로 · 상위 2개' });
  await page.bringToFront();
  await page.waitForFunction(() => !document.hidden);
  await summary.focus();
  await summary.press('Enter');
  const previous = await summary.elementHandle();
  await page.clock.fastForward(60_000);
  await page.waitForFunction(element => !element.isConnected, previous);
  assert.equal(await summary.evaluate(el => el.parentElement.open && el === document.activeElement), true);
  await page.getByTestId('refresh').click();
  await waitForRefresh(page);
  assert.equal(await summary.evaluate(el => el.parentElement.open), true);

  includeSecond = false;
  await summary.focus();
  await page.clock.fastForward(60_000);
  await summary.waitFor({ state: 'detached' });
  assert.equal(await latency.locator('h3 button').evaluate(el => el === document.activeElement), true);
});

async function exposedButtonPoint(button, overlay) {
  const buttonRect = await button.boundingBox();
  const overlayRect = await overlay.boundingBox();
  assert.ok(buttonRect && overlayRect);
  for (const relativeY of [0.5, 0.12, 0.88]) {
    for (const relativeX of [0.5, 0.12, 0.88]) {
      const x = buttonRect.x + buttonRect.width * relativeX;
      const y = buttonRect.y + buttonRect.height * relativeY;
      if (x < overlayRect.x || x > overlayRect.x + overlayRect.width
        || y < overlayRect.y || y > overlayRect.y + overlayRect.height) return { x, y };
    }
  }
  assert.fail(`expected a masked portion of the other repository control: ${JSON.stringify({ buttonRect, overlayRect })}`);
}

test('fixture worker detail keeps its own period and closes without activating the backdrop', { timeout: 50_000 }, async t => {
  const profile = await sandbox(t);
  const { app, page, errors, close } = await launch(profile);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1320, 700));
  await openRepositoryForm(page, 'alternate');
  await page.getByTestId('sources-skip').click();
  await page.getByTestId('demo-load').click();
  await expectText(page.locator('body'), /예시 데이터/);
  const repoSelect = page.getByTestId('repo-select');
  const storeRepo = repoSelect.getByRole('button', { name: /store-platform/ });
  const contentRepo = repoSelect.getByRole('button', { name: /content-hub/ });
  const alternateRepo = repoSelect.getByRole('button', { name: 'alternate', exact: true });
  await storeRepo.click();

  const worker = card(page, 'workers');
  await expectText(worker, /1[.,]8\s*GiB/);
  const warning = worker.locator('[data-action="detail"].dial-warning');
  await expectText(warning, /worker-2.*한도의 96%/);
  await warning.click();
  const workerDetail = detail(page, 'workers');
  await expectText(workerDetail, /983 MiB.*1 GiB.*96%/);
  assert.equal(await workerDetail.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.abs(rect.x + rect.width / 2 - innerWidth / 2) < 4
      && Math.abs(rect.y + rect.height / 2 - innerHeight / 2) < 4;
  }), true, 'detail is centered in the current window');
  assert.match(await workerDetail.evaluate(node => getComputedStyle(node, '::backdrop').backdropFilter), /blur/);
  assert.equal(await workerDetail.locator('[data-worker-instance="worker-2"]').getAttribute('aria-pressed'), 'true');
  await screenshot(page, 'desktop-worker-detail.png');
  await workerDetail.locator('[data-worker-instance="worker-1"]').click();
  await expectVisible(workerDetail.getByRole('button', { name: 'worker-2 재시작 예시 추가' }));
  await workerDetail.locator('[data-worker-range="day"]').click();
  assert.equal(await workerDetail.locator('[data-worker-instance="worker-1"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await workerDetail.locator('[data-worker-range="day"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByTestId('global-hour').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Tab');
  assert.equal(await workerDetail.evaluate(node => node.contains(document.activeElement)), true);

  const point = await exposedButtonPoint(alternateRepo, workerDetail);
  await page.mouse.click(point.x, point.y);
  await workerDetail.waitFor({ state: 'hidden' });
  await expectVisible(worker);
  assert.equal(await warning.evaluate(node => node === document.activeElement), true);
  assert.equal(await page.getByTestId('global-hour').getAttribute('aria-pressed'), 'true');
  await alternateRepo.click();
  await expectText(page.getByRole('heading', { level: 1 }), 'alternate');
  assert.deepEqual(await cardOrder(page), []);
  await contentRepo.click();
  await expectText(card(page, 'release'), /실패/);
  await storeRepo.click();

  await warning.click();
  const fullscreen = workerDetail.locator('[data-action="fullscreen"]');
  await fullscreen.click();
  await waitForFullscreen(app, true);
  await fullscreen.click();
  await waitForFullscreen(app, false);
  await expectVisible(workerDetail);
  await workerDetail.locator('[data-action="close-detail"]').click();
  await workerDetail.waitFor({ state: 'hidden' });
  assert.equal(await warning.evaluate(node => node === document.activeElement), true);

  const notice = worker.locator('.dial-notice');
  await expectVisible(notice);
  await notice.locator('[data-action="dismiss"]').click();
  await notice.waitFor({ state: 'hidden' });
  await warning.click();
  await workerDetail.locator('[data-action="simulate"]').click();
  await page.keyboard.press('Escape');
  await expectText(notice, /재시작 3회/);
  const mute = worker.locator('[data-action="mute"]');
  await mute.click();
  await notice.waitFor({ state: 'hidden' });
  await contentRepo.click();
  await storeRepo.click();
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  await notice.waitFor({ state: 'hidden' });

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(320, 660));
  await page.waitForFunction(() => innerWidth === 320);
  await expectVisible(worker);
  await warning.click();
  await expectText(workerDetail, /983 MiB.*1 GiB.*96%/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await screenshot(page, 'desktop-narrow-worker-detail.png');
  await page.keyboard.press('Escape');
  await workerDetail.waitFor({ state: 'hidden' });
  assert.equal(await warning.evaluate(node => node === document.activeElement), true);

  const memory = card(page, 'memory').locator('h3 button');
  await memory.scrollIntoViewIfNeeded();
  const initialScroll = await page.evaluate(() => scrollY);
  assert.ok(initialScroll > 0);
  await memory.click();
  await expectVisible(detail(page, 'memory'));
  await page.keyboard.press('Escape');
  await detail(page, 'memory').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => scrollY), initialScroll);
  assert.equal(await memory.evaluate(node => node === document.activeElement), true);

  await memory.click();
  const memoryDetail = detail(page, 'memory');
  await memoryDetail.locator('[data-action="fullscreen"]').click();
  await waitForFullscreen(app, true);
  await memoryDetail.locator('[data-action="close-detail"]').click();
  await waitForFullscreen(app, false);
  await memoryDetail.waitFor({ state: 'hidden' });
  await page.waitForFunction(expected => scrollY === expected, initialScroll);
  assert.equal(await memory.evaluate(node => node === document.activeElement), true);
  assert.deepEqual(errors, []);

  await close();
  const restarted = await launch(profile);
  const persistedWorker = card(restarted.page, 'workers');
  await expectVisible(persistedWorker);
  assert.equal(await persistedWorker.locator('[data-action="mute"]').getAttribute('aria-pressed'), 'true');
  await persistedWorker.locator('.dial-notice').waitFor({ state: 'hidden' });
  assert.deepEqual(restarted.errors, []);
});
