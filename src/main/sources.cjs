const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const DAY_SECONDS = 86_400;
const SOURCE_TIMEOUT_MS = 6000;
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const METHOD_NAME = /^[A-Z][A-Z0-9-]{0,31}$/;
const OPERATIONS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function normalizeSourceConfig(kind, config) {
  if (!['prometheus', 'openapi', 'http'].includes(kind)) throw new Error('지원하지 않는 소스입니다.');
  const rawUrl = typeof config?.url === 'string' ? config.url.trim() : '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('올바른 HTTP 또는 HTTPS URL을 입력하세요.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      /[?#\\]/.test(rawUrl) || CONTROL_CHARACTERS.test(rawUrl) || rawUrl.length > 2048) {
    throw new Error('HTTP 또는 HTTPS URL을 입력하세요. URL에는 로그인 정보, 쿼리, 프래그먼트를 넣을 수 없습니다.');
  }
  const normalized = { url: url.href };
  if (kind === 'openapi') return normalized;

  for (const field of ['job', 'instance']) {
    const value = config[field];
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || value.length > 256 || CONTROL_CHARACTERS.test(value)) {
      throw new Error(`${field} 라벨 값이 올바르지 않습니다.`);
    }
    if (value.trim()) normalized[field] = value.trim();
  }
  if (kind === 'prometheus') return normalized;

  const metric = String(config.metric || 'http_request_duration_seconds').trim();
  const methodLabel = String(config.methodLabel || 'method').trim();
  const routeLabel = String(config.routeLabel || 'route').trim();
  const unit = String(config.unit || 's').trim();
  if (!METRIC_NAME.test(metric) || metric.length > 128) throw new Error('HTTP 지연 히스토그램 지표명이 올바르지 않습니다.');
  if (methodLabel === routeLabel || [methodLabel, routeLabel].some((label) => (
    !LABEL_NAME.test(label) || label.length > 64 || label.startsWith('__') || ['le', 'dial_measure'].includes(label)
  ))) throw new Error('서로 다른 HTTP 메서드와 경로 라벨 이름을 입력하세요.');
  if (!['s', 'ms'].includes(unit)) throw new Error('히스토그램 단위를 초(s) 또는 밀리초(ms)로 지정하세요.');
  return { ...normalized, metric, methodLabel, routeLabel, unit };
}

async function sourceText(url, accept) {
  const signal = AbortSignal.timeout(SOURCE_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, { headers: { Accept: accept }, redirect: 'manual', signal });
  } catch {
    throw new Error(signal.aborted ? '소스 응답 시간이 초과되었습니다.' : '소스에 연결할 수 없습니다.');
  }
  if (!response.ok) {
    const { status } = response;
    await response.body?.cancel().catch(() => {});
    if ([401, 403].includes(status)) throw new Error(`소스 읽기 권한이 없습니다 (HTTP ${status}). 이 앱은 소스 로그인이나 토큰 입력을 지원하지 않습니다.`);
    if (status >= 300 && status < 400) throw new Error('소스가 다른 주소로 이동했습니다. 최종 URL을 입력하세요.');
    if (status === 404) throw new Error('소스 주소에서 읽기 API나 명세를 찾지 못했습니다 (HTTP 404).');
    throw new Error(`소스가 조회 요청을 처리하지 못했습니다 (HTTP ${status}).`);
  }
  if (!response.body) throw new Error('소스가 빈 응답을 반환했습니다.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) break;
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
  } catch {
    throw new Error(signal.aborted ? '소스 응답 시간이 초과되었습니다.' : '소스 응답을 읽지 못했습니다.');
  } finally {
    if (bytes > MAX_RESPONSE_BYTES) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (bytes > MAX_RESPONSE_BYTES) throw new Error('소스 응답 크기가 8 MiB를 초과했습니다. 조회 범위를 좁혀 주세요.');
  return parts.join('') + decoder.decode();
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function samples(row, range) {
  if (!range) return [row.value];
  return Array.isArray(row.values) ? row.values : [];
}

function timestamp(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 8.64e12) return null;
  return new Date(seconds * 1000).toISOString();
}

function number(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function routePath(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') &&
    path.length <= 512 && !/[?#\\\s]/u.test(path) && !CONTROL_CHARACTERS.test(path);
}

function sortRoutes(left, right) {
  return left.path.localeCompare(right.path) || left.method.localeCompare(right.method);
}

async function readOpenApi(config) {
  const body = await sourceText(config.url, 'application/json, application/yaml, text/yaml, */*;q=0.1');
  let spec;
  try {
    spec = JSON.parse(body);
  } catch {
    try {
      spec = require('yaml').parse(body, { maxAliasCount: 0 });
    } catch {
      throw new Error('OpenAPI 명세를 JSON 또는 YAML로 읽을 수 없습니다.');
    }
  }
  const isOpenApi = typeof spec?.openapi === 'string' && /^3\.\d+\.\d+/.test(spec.openapi);
  if (!isRecord(spec) || !(isOpenApi || spec.swagger === '2.0')) {
    throw new Error('OpenAPI 3 또는 Swagger 2 명세 URL을 입력하세요.');
  }
  if (spec.paths != null && !isRecord(spec.paths)) throw new Error('OpenAPI 명세의 paths 항목을 읽을 수 없습니다.');
  const routes = [];
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (!routePath(path) || !isRecord(item)) continue;
    const methods = new Set(OPERATIONS.filter((method) => isRecord(item[method])).map((method) => method.toUpperCase()));
    if (isRecord(item.additionalOperations)) {
      for (const [method, operation] of Object.entries(item.additionalOperations)) {
        if (METHOD_NAME.test(method) && isRecord(operation)) methods.add(method);
      }
    }
    for (const method of methods) routes.push({ method, path });
  }
  return { routes: routes.sort(sortRoutes), observedAt: new Date().toISOString(), sourceUrl: config.url };
}

function selectors(config, filters = []) {
  for (const label of ['job', 'instance']) {
    if (config[label]) filters.push(`${label}=${JSON.stringify(config[label])}`);
  }
  return filters.length ? `{${filters.join(',')}}` : '';
}

function measure(name, expression) {
  return `label_replace(${expression}, "dial_measure", "${name}", "", "^$")`;
}

async function promQuery(config, query, time, period) {
  const url = new URL(config.url);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/v1/${period ? 'query_range' : 'query'}`;
  url.searchParams.set('query', query);
  const times = period ?? { time };
  for (const [key, value] of Object.entries(times)) url.searchParams.set(key, String(value));
  const body = await sourceText(url, 'application/json');
  let response;
  try {
    response = JSON.parse(body);
  } catch {
    throw new Error('Prometheus JSON 응답을 읽을 수 없습니다.');
  }
  if (response?.status !== 'success' || response.data?.resultType !== (period ? 'matrix' : 'vector') ||
      !Array.isArray(response.data.result)) {
    throw new Error('Prometheus 응답에 유효한 시계열이 없습니다.');
  }
  return response.data.result;
}

function hostIdentity(metric, config) {
  if (!isRecord(metric) || ['instance', 'job'].some((key) => (
    typeof metric[key] !== 'string' || !metric[key] || metric[key].length > 256 || CONTROL_CHARACTERS.test(metric[key]) ||
    (config[key] && config[key] !== metric[key])
  ))) return null;
  return { instance: metric.instance, job: metric.job };
}

function hostSeries(rows, config, range) {
  const hosts = new Map();
  for (const row of rows) {
    const identity = hostIdentity(row?.metric, config);
    const name = row?.metric?.dial_measure;
    if (!identity || !['cpu', 'total', 'available', 'cpu_time', 'total_time', 'available_time'].includes(name)) continue;
    const key = JSON.stringify(identity);
    if (!hosts.has(key)) hosts.set(key, { ...identity, values: new Map() });
    const { values } = hosts.get(key);
    for (const pair of samples(row, range)) {
      if (!Array.isArray(pair)) continue;
      const epoch = range ? pair[0] : 0;
      const value = number(pair[1]);
      if (!Number.isFinite(epoch) || value === null) continue;
      if (!values.has(epoch)) values.set(epoch, {});
      values.get(epoch)[name] = value;
    }
  }
  return hosts;
}

function memoryReading(totalBytes, available) {
  if (!(totalBytes > 0 && available >= 0 && available <= totalBytes)) return null;
  const usedBytes = totalBytes - available;
  return { totalBytes, usedBytes, percent: 100 * usedBytes / totalBytes };
}

function cpuReading(cpu) {
  const tolerance = 1e-9;
  return cpu >= -tolerance && cpu <= 100 + tolerance ? Math.max(0, Math.min(100, cpu)) : null;
}

function hostSnapshot(values) {
  const cpuPercent = cpuReading(values.cpu);
  const memory = memoryReading(values.total, values.available);
  if (cpuPercent === null && memory === null) return null;
  const times = [];
  if (cpuPercent !== null) times.push(values.cpu_time);
  if (memory !== null) times.push(values.total_time, values.available_time);
  return { cpuPercent, memory, observedAt: timestamp(Math.min(...times)) };
}

function emptyScope(config, description) {
  return new Error(config.job || config.instance
    ? `선택한 job·instance 범위에 ${description} 지표가 없습니다.`
    : `조회한 소스에 ${description} 지표가 없습니다.`);
}

async function readHosts(config, range, time) {
  const idle = `node_cpu_seconds_total${selectors(config, ['mode="idle"'])}`;
  const total = `node_memory_MemTotal_bytes${selectors(config)}`;
  const available = `node_memory_MemAvailable_bytes${selectors(config)}`;
  const values = [
    measure('cpu', `(100 * (1 - avg by (job, instance) (rate(${idle}[5m]))))`),
    measure('total', `max by (job, instance) (${total})`),
    measure('available', `max by (job, instance) (${available})`),
  ];
  const currentQuery = [...values,
    measure('cpu_time', `min by (job, instance) (timestamp(${idle}))`),
    measure('total_time', `min by (job, instance) (timestamp(${total}))`),
    measure('available_time', `min by (job, instance) (timestamp(${available}))`),
  ].join(' or ');
  const rows = await promQuery(config, currentQuery, time);
  const hosts = [];
  const keys = [];
  for (const [key, { values, ...identity }] of hostSeries(rows, config, false)) {
    const snapshot = hostSnapshot(values.get(0) ?? {});
    if (!snapshot) continue;
    hosts.push({ ...identity, ...snapshot });
    keys.push(key);
  }
  if (!hosts.length) throw emptyScope(config, 'node_exporter 호스트 CPU·RAM');

  let trendError;
  try {
    const period = { start: time - (range === 'day' ? DAY_SECONDS : 3600), end: time, step: range === 'day' ? 900 : 60 };
    const history = hostSeries(await promQuery(config, values.join(' or '), time, period), config, true);
    for (let index = 0; index < hosts.length; index += 1) {
      const observed = history.get(keys[index])?.values;
      if (!observed) continue;
      const trend = [];
      for (let epoch = period.start; epoch <= period.end; epoch += period.step) {
        const point = observed.get(epoch) ?? {};
        trend.push({ observedAt: timestamp(epoch), cpuPercent: cpuReading(point.cpu), memoryPercent: memoryReading(point.total, point.available)?.percent ?? null });
      }
      if (trend.some((point) => point.cpuPercent !== null || point.memoryPercent !== null)) hosts[index].trend = trend;
    }
  } catch (error) {
    trendError = error.message;
  }
  hosts.sort((left, right) => left.instance.localeCompare(right.instance) || left.job.localeCompare(right.job));
  const observedAt = hosts.map((host) => host.observedAt).filter(Boolean).sort().at(0) ?? null;
  return { hosts, observedAt, sourceUrl: config.url, ...(trendError && { trendError }) };
}

function httpIdentity(metric, config) {
  if (!isRecord(metric)) return null;
  const rawMethod = metric[config.methodLabel];
  const method = typeof rawMethod === 'string' ? rawMethod.toUpperCase() : '';
  const path = metric[config.routeLabel];
  // The label must contain a normalized route template. Discard obvious raw identifiers too.
  if (!METHOD_NAME.test(method) || !routePath(path) || /%/.test(path) ||
      path.split('/').some((part) => /^\d+$|^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$|^[\da-f]{16,}$/i.test(part))) return null;
  return { method, path };
}

function routeSeries(rows, config, range) {
  const routes = new Map();
  for (const row of rows) {
    const identity = httpIdentity(row?.metric, config);
    const measure = row?.metric?.dial_measure;
    if (!identity || !['count', 'bucket'].includes(measure)) continue;
    const upper = row.metric.le === '+Inf' ? Infinity : number(row.metric.le);
    if (measure === 'bucket' && !(upper !== null && upper >= 0)) continue;
    const key = `${identity.method} ${identity.path}`;
    if (!routes.has(key)) routes.set(key, { ...identity, values: new Map() });
    const { values } = routes.get(key);
    for (const pair of samples(row, range)) {
      if (!Array.isArray(pair)) continue;
      const epoch = range ? pair[0] : 0;
      const value = number(pair[1]);
      if (!Number.isFinite(epoch) || value === null || value < 0) continue;
      if (!values.has(epoch)) values.set(epoch, { count: null, buckets: new Map() });
      const point = values.get(epoch);
      if (measure === 'count') point.count = value;
      else point.buckets.set(upper, value);
    }
  }
  return routes;
}

function histogram(bucketMap) {
  if (bucketMap.size < 2 || !bucketMap.has(Infinity)) return null;
  let previous = 0;
  const buckets = [...bucketMap].sort(([left], [right]) => left - right);
  for (const bucket of buckets) {
    if (previous - bucket[1] > (previous + bucket[1]) * 1e-12) return null;
    bucket[1] = Math.max(previous, bucket[1]);
    previous = bucket[1];
  }
  return buckets;
}

function p95(buckets, unit) {
  const samples = buckets.at(-1)[1];
  if (samples === 0) return null;
  const rank = samples * 0.95;
  const first = buckets.findIndex(([, count]) => count >= rank);
  const [upper, count] = buckets[first];
  const [lower, previous] = buckets[first - 1] ?? [0, 0];
  const quantile = upper === Infinity ? lower : lower + (upper - lower) * (rank - previous) / (count - previous);
  return Math.round(quantile * (unit === 's' ? 1000 : 1) * 1000) / 1000;
}

function sameTimeBaseline(values, current) {
  if (!values || !current) return null;
  const combined = new Map(current.map(([upper]) => [upper, 0]));
  let measured = false;
  for (const { buckets } of values.values()) {
    const day = histogram(buckets);
    if (!day || day.length !== combined.size || day.some(([upper]) => !combined.has(upper))) continue;
    measured = true;
    for (const [upper, count] of day) combined.set(upper, combined.get(upper) + count);
  }
  return measured && Number.isFinite(combined.get(Infinity)) ? [...combined] : null;
}

async function readHttp(config, range, time) {
  const duration = range === 'day' ? '24h' : '1h';
  const labels = `${config.methodLabel}, ${config.routeLabel}`;
  const where = selectors(config);
  const buckets = measure('bucket', `sum by (${labels}, le) (increase(${config.metric}_bucket${where}[${duration}]))`);
  const counts = measure('count', `sum by (${labels}) (increase(${config.metric}_count${where}[${duration}]))`);
  const current = routeSeries(await promQuery(config, `${counts} or ${buckets}`, time), config, false);
  const routes = [];
  for (const [key, { method, path, values }] of current) {
    const point = values.get(0);
    if (!point) continue;
    const currentHistogram = histogram(point.buckets);
    const samples = currentHistogram?.at(-1)[1] ?? null;
    const count = point.count ?? samples;
    if (count === null) continue;
    routes.push({ key, method, path, count: Math.round(count), currentHistogram });
  }
  if (!routes.length) throw emptyScope(config, '메서드·경로 템플릿으로 모인 HTTP 요청 수와 히스토그램');

  let history;
  let baselineError;
  if (routes.some(({ currentHistogram }) => currentHistogram !== null)) {
    try {
      const period = { start: time - 7 * DAY_SECONDS, end: time - DAY_SECONDS, step: DAY_SECONDS };
      history = routeSeries(await promQuery(config, buckets, time, period), config, true);
    } catch (error) {
      baselineError = error.message;
    }
  }
  return {
    routes: routes.map(({ key, currentHistogram, ...route }) => {
      const baseline = sameTimeBaseline(history?.get(key)?.values, currentHistogram);
      return {
        ...route,
        p95Ms: currentHistogram ? p95(currentHistogram, config.unit) : null,
        samples: currentHistogram ? Math.round(currentHistogram.at(-1)[1]) : null,
        baselineP95Ms: baseline ? p95(baseline, config.unit) : null,
        baselineSamples: baseline ? Math.round(baseline.at(-1)[1]) : null,
        latencyMeasured: currentHistogram !== null,
      };
    }).sort(sortRoutes),
    observedAt: timestamp(time),
    sourceUrl: config.url,
    ...(baselineError && { baselineError }),
  };
}

function readSource(kind, input, range) {
  const config = normalizeSourceConfig(kind, input);
  const time = Math.floor(Date.now() / 1000);
  if (kind === 'openapi') return readOpenApi(config);
  if (kind === 'prometheus') return readHosts(config, range, time);
  return readHttp(config, range, time);
}

module.exports = { normalizeSourceConfig, readSource };
