import { escapeHtml } from './model.js';

export const CATALOG = [
  {id: 'workers', title: '실행 단위', description: '배포 그룹과 서비스, 복제본'},
  {id: 'release', title: '빌드와 운영 버전', description: '최근 CI 결과와 확인된 실배포'},
  {id: 'latency', title: 'API 응답시간', description: '고정 경로, p95 증가량과 현재 순위'},
  {id: 'host', title: '호스트 자원', description: '호스트별 CPU와 RAM'},
  {id: 'traffic', title: 'API 호출량', description: '메서드·경로별 요청 수'},
  {id: 'memory', title: '컨테이너 메모리', description: '현재 사용량, 관측 피크, 설정 상한'},
  {id: 'changes', title: '마지막 확인 이후', description: '저장소와 환경별 변화'},
  {id: 'logs', title: '오류 로그', description: '같은 환경의 최근 오류 기록'},
  {id: 'routes', title: 'API 경로', description: '발견한 HTTP 메서드와 경로 템플릿'},
];

const cardById = new Map(CATALOG.map(card => [card.id, card]));
const DEMO_DAY = '2026-11-30';
const DEMO_TIME = `${DEMO_DAY}T15:00:00+09:00`;
const SIMULATED_WORKER = 'worker-2';
const fixtureData = {
  store: {
    ci: ['Jenkins #184', '성공', '14:16', '7ac91e2'],
    version: ['v1.8.4', '14:18', '7ac91e2'],
    host: {instance: 'store-prod-01', job: 'node', cpuPercent: 40, memory: {usedBytes: 4 * 1024 ** 3, totalBytes: 8 * 1024 ** 3, percent: 50}, observedAt: DEMO_TIME},
    memory: {name: 'payments-api', used: 1024, limit: 2048, hour: [1280, '14:32'], day: [1480, '09:18']},
    logs: [['14:35:10', 'GatewayTimeout', 3], ['14:33:12', 'GatewayTimeout', 5], ['09:20:03', 'GatewayTimeout', 9]],
    events: [['14:35', '결제 승인 시간 초과', 'logs'], ['14:32', '메모리 1,280 MiB 관측', 'memory'], ['14:18', 'v1.8.4 배포 확인', 'release']],
    routes: [
      ['GET', '/orders', 6840, 106120, 195, 127, 105],
      ['POST', '/payments/confirm', 2140, 30340, 720, 430, 180],
      ['GET', '/orders/{id}', 1320, 18142, 245, 174, 150],
      ['POST', '/refunds', 12, 90, 700, 510, 480],
      ['GET', '/legacy/status', 0, 3, null, null, null],
      ['POST', '/webhooks/partner', null, null, null, null, null],
      ['GET', '/catalog/search', 864, 9825, 585, 390, 310],
      ['POST', '/reports/export', 60, 860, 1300, 1270, 1250],
      ['GET', '/delivery/quotes', 207, 2210, 475, 361, 260],
      ['GET', '/offers/{id}', 102, 1160, 335, 272, null],
    ],
  },
  content: {
    ci: ['GitHub Actions #96', '실패', '14:41', 'f3a20c1'],
    version: ['v0.9.2', '11:05', 'b61ef54'],
    host: {instance: 'content-prod-01', job: 'node', cpuPercent: 12, memory: {usedBytes: 2.6 * 1024 ** 3, totalBytes: 4 * 1024 ** 3, percent: 65}, observedAt: DEMO_TIME},
    memory: {name: 'content-api', used: 184, limit: null, hour: [236, '14:47'], day: [380, '10:12']},
    events: [['14:41', '최근 빌드 #96 실패 · v0.9.2 운영 중', 'release']],
    routes: [
      ['GET', '/articles', 812, 11230, 420, 258, 200],
      ['GET', '/articles/{id}', 490, 8300, 220, 163, 145],
      ['GET', '/tags', 101, 1620, 104, 103, 105],
      ['POST', '/drafts', 3, 39, 790, 510, 450],
      ['GET', '/archive', 0, 0, null, null, null],
      ['POST', '/imports', null, null, null, null, null],
      ['POST', '/articles/publish', 182, 2145, 805, 405, 230],
      ['GET', '/assets/search', 206, 2830, 780, 580, 520],
      ['POST', '/assets/render', 67, 756, 1450, 1420, 1400],
      ['POST', '/preview', 54, 618, 690, 640, null],
    ],
  },
};

const workerSeries = [
  [-540, 530, 610, 478], [-360, 515, 665, 438], [-180, 500, 590, 385],
  [0, 448, 445, 285], [180, 385, 398, 323], [360, 455, 515, 433],
  [540, 624, 675, 616], [558, 785, 885, 767], [630, 564, 650, 517],
  [720, 600, 704, 498], [780, 534, 594, 418], [840, 461, 570, 444],
  [850, 488, 652, 519], [860, 452, 718, 417], [870, 493, 793, 516],
  [872, 582, 850, 596], [880, 507, 895, 441], [890, 521, 942, 452],
  [900, 501, 983, 359],
];

const formatting = new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 2});
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const format = value => formatting.format(value);
const formatTime = value => value ? `${timestamp.format(new Date(value))} KST` : '미확인';
const bytes = value => value >= 1024 ** 3 ? `${format(value / 1024 ** 3)} GiB` : `${format(value / 1024 ** 2)} MiB`;
const percent = value => value === null || value === undefined ? '미계측' : `${format(value)}%`;
const sampleCount = value => value === null || value === undefined ? '미계측' : `${format(value)}건`;
const windowLabel = range => range === 'day' ? '24시간' : '1시간';
const note = value => `<p class="dial-note">${escapeHtml(value)}</p>`;
const stat = (value, label) => `<div class="dial-stat"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`;
const button = (action, label, attributes = '') => `<button type="button" data-action="${action}" ${attributes}>${escapeHtml(label)}</button>`;
const cardLink = (id, label) => button('detail', label, `class="dial-text-button" data-id="${id}"`);
const rows = pairs => `<dl class="dial-rows">${pairs.map(([label, value]) =>
  `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`;

const sourceTypes = {
  prometheus: 'Prometheus',
  openapi: 'OpenAPI',
  http: 'HTTP 계측',
};

function fixtureFor(repo, env) {
  return !env?.name || env.name.toLowerCase() === 'production' ? fixtureData[repo?.fixture] : undefined;
}

function sourceReason(env, key, empty) {
  if (!env.sources?.[key]) return `${sourceTypes[key]} 연결 필요`;
  const reading = env.readings?.[key];
  if (reading?.status === 'error') return reading.error || '조회 실패';
  return reading?.status === 'ok' ? empty : '수집 항목 확인 중';
}

export function cardAvailability(repo, env, id) {
  const demo = fixtureFor(repo, env);
  const readings = env.readings ?? {};
  const routes = readings.http?.data?.routes ?? [];
  switch (id) {
    case 'workers': return demo === fixtureData.store ? '' : 'store-platform 예시에서만 제공';
    case 'logs': return demo?.logs ? '' : 'store-platform 예시에서만 제공';
    case 'release':
    case 'memory':
    case 'changes': return demo ? '' : '예시에서만 제공';
    case 'host': return demo || readings.prometheus?.data?.hosts?.length ? '' : sourceReason(env, 'prometheus', '호스트 CPU·RAM 시계열 미제공');
    case 'routes':
      return demo || routes.length || readings.openapi?.data?.routes?.length
        ? '' : sourceReason(env, 'openapi', '발견한 API 경로 없음');
    case 'traffic':
      return demo || routes.some(route => route.count != null)
        ? '' : sourceReason(env, 'http', '요청 수 계측 미제공');
    case 'latency':
      return demo || routes.some(route => route.samples != null)
        ? '' : sourceReason(env, 'http', '요청 지연 히스토그램 미제공');
    default: return '지원 항목 없음';
  }
}

export function defaultCards(repo, env) {
  return CATALOG.filter(({id}) => id !== 'routes' && !cardAvailability(repo, env, id)).map(({id}) => id);
}

function sourceStatus(reading, label, detailed) {
  if (!reading) return '';
  if (reading.status === 'error') {
    const message = detailed ? `${label} · ${reading.error || '조회 실패'}` : '조회 실패';
    return `<p class="dial-source-error"${detailed ? ' role="status"' : ''}>${escapeHtml(message)}${reading.lastSuccessAt ? ' · 이전 값 표시' : ''}</p>`;
  }
  if (reading.status === 'loading') return note(`${label} 조회 중…`);
  return '';
}

function sourceTimes(reading, observedAt) {
  if (!observedAt && !reading?.lastSuccessAt) return '';
  return rows([['최신 관측 시각', formatTime(observedAt)], ['마지막 조회 성공', formatTime(reading?.lastSuccessAt)]]);
}

function hostTrend(trend, range) {
  if (!trend?.some(point => point.cpuPercent != null || point.memoryPercent != null)) return '';
  const series = (measure) => {
    const segments = [];
    let points = [];
    for (const [index, sample] of trend.entries()) {
      if (sample[measure] == null) {
        if (points.length) segments.push(points);
        points = [];
        continue;
      }
      const x = index / Math.max(1, trend.length - 1) * 800;
      points.push(`${x.toFixed(1)},${(100 - sample[measure]).toFixed(1)}`);
    }
    if (points.length) segments.push(points);
    return segments.map(path => path.length > 1 ? `<polyline points="${path.join(' ')}" />`
      : `<circle cx="${path[0].split(',')[0]}" cy="${path[0].split(',')[1]}" r="2" />`).join('');
  };
  const first = formatTime(trend.at(0).observedAt);
  const last = formatTime(trend.at(-1).observedAt);
  const gap = trend.some(point => point.cpuPercent == null || point.memoryPercent == null);
  return `<h4>최근 ${windowLabel(range)} 호스트 사용률 추이</h4>
    <figure class="dial-chart" aria-label="CPU와 RAM 사용률, ${escapeHtml(first)}부터 ${escapeHtml(last)}까지">
      <div class="dial-chart-y" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
      <svg viewBox="0 0 800 100" preserveAspectRatio="none" aria-hidden="true">
        <line class="dial-chart-grid" x1="0" x2="800" y1=".5" y2=".5"/>
        <line class="dial-chart-grid" x1="0" x2="800" y1="50" y2="50"/>
        <line class="dial-chart-grid" x1="0" x2="800" y1="99.5" y2="99.5"/>
        <g class="dial-trend-cpu">${series('cpuPercent')}</g>
        <g class="dial-trend-memory">${series('memoryPercent')}</g>
      </svg>
      <div class="dial-chart-x" aria-hidden="true"><span>${escapeHtml(first)}</span><span>${escapeHtml(last)}</span></div>
    </figure>
    ${note(`실선 CPU · 점선 RAM${gap ? ' · 비어 있는 구간은 표본 없음' : ''}`)}`;
}

function peakHostStat(hosts, label, usage) {
  let peak = null;
  let name = '';
  for (const host of hosts) {
    const value = usage(host);
    if (value != null && (peak === null || value > peak)) {
      peak = value;
      name = `${host.instance} · ${host.job}`;
    }
  }
  return stat(percent(peak), name ? `${label} 최고 · ${name}` : `${label} 최고`);
}

function hostCard(env, demo, range, detailed) {
  const reading = env.readings?.prometheus;
  const data = demo ? {hosts: [demo.host], observedAt: demo.host.observedAt} : reading?.data;
  const hosts = data?.hosts ?? [];
  const content = !detailed && hosts.length > 1 ? `<div class="dial-stats">
    ${peakHostStat(hosts, 'CPU', host => host.cpuPercent)}
    ${peakHostStat(hosts, 'RAM', host => host.memory?.percent)}</div>` : hosts.map(host => {
    const memory = host.memory;
    return `<section class="dial-host">
      <h4>${escapeHtml(host.instance)} ${detailed && host.job ? `<span>· ${escapeHtml(host.job)}</span>` : ''}</h4>
      <div class="dial-stats">${stat(percent(host.cpuPercent), 'CPU 사용률')}
        ${stat(memory ? percent(memory.percent) : '미계측', 'RAM 사용률')}</div>
      ${memory ? note(`RAM ${bytes(memory.usedBytes)} / ${bytes(memory.totalBytes)}`) : ''}
      ${detailed ? note(`관측 ${formatTime(host.observedAt)}`) + hostTrend(host.trend, range) : ''}
    </section>`;
  }).join('');
  const source = detailed && data?.sourceUrl ? button('open-source', 'Prometheus 원본 열기 ↗', 'class="dial-text-button" data-id="prometheus"') : '';
  return sourceStatus(reading, 'Prometheus', detailed) + content
    + (!hosts.length ? note('호스트 시계열을 확인할 수 없습니다.') : '')
    + (!detailed && hosts.length > 1 ? note(`호스트 ${hosts.length}개`) : '')
    + (!demo ? note('컨테이너 소속 저장소 미확인') : '')
    + (detailed && !demo ? sourceTimes(reading, data?.observedAt) : '')
    + (detailed && data?.trendError ? note(`호스트 추이 조회 실패 · ${data.trendError}`) : '')
    + (detailed && !demo ? button('refresh', '다시 조회', 'class="dial-button"') + source : '');
}

function releaseCard(demo, detailed) {
  const [build, result, ciTime, builtCommit] = demo.ci;
  const [version, deployedAt, runningCommit] = demo.version ?? ['미확인', '미확인', '미확인'];
  if (!detailed) {
    return `<div class="dial-stats">
      ${stat(version, '현재 운영 버전')}
      ${stat(result, `최근 빌드 · ${build}`)}
    </div>${note(`운영 확인 ${deployedAt} · 빌드 ${ciTime}`)}`;
  }
  return `<h4>최근 CI 빌드</h4>${rows([['실행', build], ['결과', result], ['시각', ciTime], ['빌드 커밋', builtCommit]])}
    <h4>실제 운영 버전</h4>${rows([['확인 버전', version], ['배포 확인 시각', deployedAt], ['인스턴스 커밋', runningCommit]])}`;
}

function memoryCard(demo, range, detailed) {
  const {name, used, limit} = demo.memory;
  const [peak, peakAt] = demo.memory[range === 'day' ? 'day' : 'hour'];
  const limitValue = limit ? `${format(limit)} MiB` : '미설정';
  const content = `<div class="dial-stats">
    ${stat(`${format(used)} MiB`, `${name} 현재`)}
    ${stat(`${format(peak)} MiB`, `관측 피크 · ${peakAt}`)}
  </div>${note(`설정 상한 ${limitValue} · 최근 ${windowLabel(range)}`)}`;
  if (!detailed) return content;
  return content + rows([['상한 중 현재 사용', limit ? percent(used / limit * 100) : '미설정'],
    ['상한 중 관측 피크', limit ? percent(peak / limit * 100) : '미설정'],
    ['호스트 전체 용량 중 사용', `${format(used / (demo.host.memory.totalBytes / 1024 ** 2) * 100)}%`],
    ['호스트 사용량 중 비중', `${format(used / (demo.host.memory.usedBytes / 1024 ** 2) * 100)}%`]])
    + (demo.logs ? cardLink('logs', '피크 전후 오류 보기 →') : note('오류 로그 미연결'));
}

function routeId(route) {
  return `${route.method} ${route.path}`;
}

function routeName(route) {
  return `<span class="dial-route"><span>${escapeHtml(route.method)}</span><strong>${escapeHtml(route.path)}</strong></span>`;
}

function apiRoutes(env, demo, range) {
  if (demo) {
    return demo.routes.map(([method, path, hour, day, hourP95, dayP95, baselineP95Ms]) => {
      const count = range === 'day' ? day : hour;
      return {method, path, count, samples: count, p95Ms: range === 'day' ? dayP95 : hourP95,
        baselineP95Ms, baselineSamples: baselineP95Ms !== null ? count * 7 : null};
    });
  }
  const combined = new Map((env.readings?.openapi?.data?.routes ?? []).map(route => [routeId(route), route]));
  for (const route of env.readings?.http?.data?.routes ?? []) combined.set(routeId(route), route);
  return [...combined.values()];
}

function pinButton(env, route) {
  const key = routeId(route);
  const on = env.pins.includes(key);
  return button('pin', on ? '고정 해제' : '고정',
    `class="dial-button" data-id="${escapeHtml(key)}" aria-label="${escapeHtml(key)} ${on ? '고정 해제' : '고정'}" aria-pressed="${on}"`);
}

function apiObservation(samples, p95) {
  if (samples == null) return '미계측';
  if (!samples) return '표본 없음 · 0건';
  if (samples < 20) return `표본 부족 · ${sampleCount(samples)}`;
  return p95 == null ? `p95 미제공 · ${sampleCount(samples)}` : `${format(p95)} ms · ${sampleCount(samples)}`;
}

function routeList(env, routes, mode, withPins) {
  if (!routes.length) return note('표시할 경로 없음');
  return `<ul class="dial-route-list">${routes.map(route => {
    let value = '';
    if (mode === 'traffic') value = sampleCount(route.count);
    if (mode === 'latency') value = route.missingReason ?? apiObservation(route.samples, route.p95Ms);
    if (mode === 'change') value = `+${format(route.p95Ms - route.baselineP95Ms)} ms`;
    const comparison = mode === 'latency' && withPins && !route.missingReason
      ? note(`평소 p95 ${apiObservation(route.baselineSamples, route.baselineP95Ms)}`) : '';
    return `<li><div class="dial-route-line">${routeName(route)}
      <div class="dial-route-value">${value ? `<span>${escapeHtml(value)}</span>` : ''}${withPins || route.missingReason ? pinButton(env, route) : ''}</div>
    </div>${comparison}</li>`;
  }).join('')}</ul>`;
}

function rankGroup(env, label, ranked, mode, detail, emptyMessage) {
  const title = ranked.length ? `${label} 상위 ${ranked.length}개` : label;
  if (!detail && ranked.length > 1) {
    const leader = ranked[0];
    const first = mode === 'change' ? `+${format(leader.p95Ms - leader.baselineP95Ms)} ms`
      : apiObservation(leader.samples, leader.p95Ms);
    return `<details class="dial-rank-fold" data-rank="${mode}"><summary><span>${escapeHtml(title)}</span>
      <span class="dial-route-line">${routeName(leader)}<span>${escapeHtml(first)}</span></span></summary>
      ${routeList(env, ranked.slice(1), mode, false)}</details>`;
  }
  return `<section class="dial-rank"><h4>${escapeHtml(title)}</h4>${ranked.length ? routeList(env, ranked, mode, false) : note(emptyMessage)}</section>`;
}

function latencyCard(env, routes, detailed) {
  const valid = routes.filter(route => route.samples >= 20 && route.p95Ms != null);
  const slow = [...valid].sort((left, right) => right.p95Ms - left.p95Ms || routeId(left).localeCompare(routeId(right))).slice(0, 5);
  const delta = route => route.p95Ms - route.baselineP95Ms;
  const comparable = valid.filter(route => route.baselineSamples >= 20 && route.baselineP95Ms != null);
  const changed = comparable.filter(route => delta(route) > 0)
    .sort((left, right) => delta(right) - delta(left) || routeId(left).localeCompare(routeId(right))).slice(0, 5);
  const reading = env.readings?.http;
  let currentEmpty = '현재 p95 표본 부족 · 경로당 20건 이상 필요';
  if (!routes.some(route => route.samples != null)) {
    currentEmpty = reading?.data ? '현재 p95 미계측 · 지연 히스토그램 필요' : '선택한 기간의 p95 미확인';
  }
  const baselineError = reading?.data?.baselineError;
  let comparisonEmpty = '비교 가능한 경로에서 p95 증가 없음';
  if (baselineError) comparisonEmpty = `지난 7일 비교 조회 실패 · ${baselineError}`;
  else if (!valid.length) comparisonEmpty = currentEmpty;
  else if (!comparable.length) comparisonEmpty = '비교할 과거 표본 부족 · 경로당 20건 이상 필요';
  const byKey = new Map(routes.map(route => [routeId(route), route]));
  const pinned = env.pins.map(key => {
    if (byKey.has(key)) return byKey.get(key);
    const [method, path] = key.split(' ');
    let missingReason = '선택한 기간의 관측 여부 미확인';
    if (reading?.status === 'ok') missingReason = '이번 조회에서 미관측';
    else if (reading?.data) missingReason = '마지막 성공 조회에서 미관측';
    return {method, path, missingReason};
  });
  const ranks = !valid.length && comparisonEmpty === currentEmpty ? note(currentEmpty)
    : `<div class="${detailed ? 'dial-rank-pair' : 'dial-rank-stack'}">
      ${rankGroup(env, '평소 대비 p95 증가량', changed, 'change', detailed, comparisonEmpty)}
      ${rankGroup(env, '현재 p95', slow, 'latency', detailed, currentEmpty)}
    </div>`;
  return (pinned.length ? `<section class="dial-rank"><h4>고정한 API · p95</h4>${routeList(env, pinned, 'latency', false)}</section>` : '')
    + ranks
    + (detailed ? note('순위는 최대 5개. 증가량은 현재와 지난 7일 같은 시간대에 각각 표본 20건 이상일 때 계산합니다.')
      + `<section class="dial-rank"><h4>전체 경로 · 고정 관리</h4>${routeList(env, routes, 'latency', true)}</section>` : '');
}

function httpScope(config) {
  if (!config) return '';
  const labels = ['job', 'instance'].filter(key => config[key]).map(key => `${key}=${config[key]}`);
  return `HTTP 집계 범위 · ${labels.join(' · ') || '연결한 소스 전체'}`;
}

function apiCard(env, demo, id, range, detailed) {
  const routes = apiRoutes(env, demo, range);
  const detailReading = env.readings?.[id === 'routes' ? 'openapi' : 'http'];
  const sourceKey = id === 'routes' ? 'openapi' : 'http';
  const source = detailed && detailReading?.data?.sourceUrl
    ? button('open-source', `${sourceTypes[sourceKey]} 원본 열기 ↗`, `class="dial-text-button" data-id="${sourceKey}"`) : '';
  const times = !demo && detailed ? sourceTimes(detailReading, detailReading?.data?.observedAt) + source : '';
  if (id === 'routes') {
    return sourceStatus(detailReading, 'OpenAPI', detailed) + note(`총 ${routes.length}개`)
      + routeList(env, detailed ? routes : routes.slice(0, 4), 'routes', detailed) + times;
  }
  const context = detailed ? note([`최근 ${windowLabel(range)}`, !demo && httpScope(env.sources.http)].filter(Boolean).join(' · ')) : '';
  const status = sourceStatus(detailReading, 'HTTP 계측', detailed) + context;
  if (id === 'latency') {
    return status + latencyCard(env, routes, detailed) + times;
  }
  const sorted = [...routes].sort((left, right) => (right.count ?? -1) - (left.count ?? -1));
  return status + routeList(env, detailed ? sorted : sorted.slice(0, 5), 'traffic', detailed) + times;
}

function logsCard(demo, range, detailed, context) {
  if (context?.from === 'workers') return note(`${context.worker} · 최근 ${windowLabel(context.workerRange)} 오류 로그 미계측`);
  const limit = context?.from === 'memory' ? demo.memory[range][1] : null;
  const minuteOfDay = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const logs = demo.logs.filter(([time]) => limit ? Math.abs(minuteOfDay(time) - minuteOfDay(limit)) <= 10
    : range === 'day' || time >= '14:00');
  const count = logs.reduce((total, [, , n]) => total + n, 0);
  return stat(sampleCount(count), limit ? `메모리 피크 ${limit} 전후 10분` : `최근 ${windowLabel(range)} 오류`)
    + (detailed ? rows(logs.map(([time, name, n]) => [time, `${name} · ${sampleCount(n)}`])) : note(logs[0]?.[1] ?? '오류 없음'));
}

function changesCard(env, demo, detailed) {
  const checkedAt = env.checkedAt;
  const latest = checkedAt ? demo.events.filter(([time]) => new Date(`${DEMO_DAY}T${time}:00+09:00`) > new Date(checkedAt)) : [];
  return note(checkedAt ? `확인 기준 ${formatTime(checkedAt)} · 변화 ${sampleCount(latest.length)}` : '확인 기준 없음')
    + (detailed ? rows(latest.map(([time, label]) => [time, label])) : '')
    + (detailed && !checkedAt ? `<h4>최근 기록</h4>${rows(demo.events.map(([time, label]) => [time, label]))}` : '')
    + button('mark-checked', '확인 완료', 'class="dial-button"');
}

function workerRestarts(env) {
  return env.fixtureWorkerRestarts ?? 2;
}

function workerCard(env, pulse) {
  const restarts = workerRestarts(env);
  const event = `workers:restart:${restarts}`;
  const muted = env.muted.includes('workers');
  const openNotice = !muted && !env.dismissed.includes(event);
  return `<div class="dial-stats">${stat('3개', 'worker 실행 중')}${stat('1.8 GiB', '워커 메모리 합계')}</div>
    <button type="button" class="dial-warning" data-action="detail" data-id="workers">
      <span aria-hidden="true">!</span><span>1개가 메모리 상한의 <strong>96%</strong></span><span aria-hidden="true">→</span>
    </button>
    ${openNotice ? `<div class="dial-notice${pulse ? ' dial-pulse' : ''}">
      <span class="dial-notice-mark" aria-hidden="true">!</span>
      ${cardLink('workers', `워커 재시작 ${restarts}회 →`)}
      ${button('dismiss', '×', `class="dial-text-button" data-id="${event}" aria-label="이번 재시작 알림 닫기"`)}
    </div>` : ''}
    ${rows([['같은 그룹', 'web · 1개 / api · 1개']])}
    <div class="dial-worker-foot"><span>Compose · store</span>
      ${button('mute', muted ? '이 카드 알림 켜기' : '이 카드 알림 끄기', `class="dial-text-button" data-id="workers" aria-pressed="${muted}"`)}
    </div>`;
}

function workerClock(minutes) {
  const minuteOfDay = (minutes + 1440) % 1440;
  const hour = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  return `${minutes < 0 ? '어제 ' : ''}${hour}:${String(minuteOfDay % 60).padStart(2, '0')}`;
}

function workerDetail(env, detail) {
  const names = ['worker-1', 'worker-2', 'worker-3'];
  const selected = names.indexOf(detail.worker) + 1;
  const day = detail.workerRange === 'day';
  const series = day ? workerSeries : workerSeries.filter(row => row[0] >= 840);
  const first = series.at(0);
  const latest = series.at(-1);
  const peak = series.reduce((highest, row) => row[selected] > highest[selected] ? row : highest);
  const used = latest[selected];
  const change = used - first[selected];
  const saturation = Math.round(used / 1024 * 100);
  const points = series.map(([minute, ...samples]) => {
    const x = (minute - first[0]) / (latest[0] - first[0]) * 800;
    const y = (1 - samples[selected - 1] / 1024) * 100;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const summary = `${detail.worker} 메모리 ${first[selected]} MiB에서 ${used} MiB. 관측 피크 ${peak[selected]} MiB. 상한 1 GiB.`;
  const ticks = day ? ['어제 15:00', '03:00', '오늘 15:00'] : ['14:00', '14:30', '15:00'];
  const namesTabs = names.map(name => `<button type="button" data-worker-instance="${name}" aria-pressed="${name === detail.worker}">${name}</button>`).join('');
  const rangeTabs = ['hour', 'day'].map(range => `<button type="button" data-worker-range="${range}" aria-pressed="${range === detail.workerRange}">${windowLabel(range)}</button>`).join('');
  const meters = [1, 0, 2].map(index => {
    const memory = latest[index + 1];
    const ratio = Math.round(memory / 1024 * 100);
    return `<div class="dial-worker-meter"><div><strong>${names[index]}</strong><strong>${ratio}%</strong></div>
      <meter min="0" max="1024" low="921" high="921" value="${memory}" optimum="0" aria-label="${names[index]} 메모리"></meter>
      ${note(`${memory} MiB / 1 GiB · 재시작 ${index === 1 ? workerRestarts(env) : 0}회`)}</div>`;
  }).join('');
  return `<section class="dial-worker-detail"><h4>인스턴스 메모리 추이</h4>
    <div class="dial-chart-controls">
      <div class="dial-chart-tabs" role="group" aria-label="워커 인스턴스">${namesTabs}</div>
      <div class="dial-chart-tabs" role="group" aria-label="워커 메모리 조회 기간">${rangeTabs}</div>
    </div>
    <div class="dial-chart-head"><strong>${detail.worker} · ${used} MiB / 1 GiB · ${saturation}%</strong>
      <span>${windowLabel(detail.workerRange)} 변화 ${change > 0 ? '+' : ''}${change} MiB</span></div>
    <figure class="dial-chart" aria-label="${summary}">
      <div class="dial-chart-y" aria-hidden="true"><span>1,024</span><span>512</span><span>0</span></div>
      <svg viewBox="0 0 800 100" preserveAspectRatio="none" aria-hidden="true">
        <line class="dial-chart-limit" x1="0" x2="800" y1="1" y2="1"/>
        <line class="dial-chart-grid" x1="0" x2="800" y1="50" y2="50"/>
        <line class="dial-chart-grid" x1="0" x2="800" y1="99.5" y2="99.5"/>
        <polygon points="0,100 ${points.join(' ')} 800,100"/>
        <polyline points="${points.join(' ')}"/>
      </svg>
      <div class="dial-chart-x" aria-hidden="true">${ticks.map(tick => `<span>${tick}</span>`).join('')}</div>
    </figure>
    <div class="dial-chart-caption"><span>처음 ${first[selected]} MiB</span>
      <span>관측 피크 ${peak[selected]} MiB · ${workerClock(peak[0])}</span><span>점선은 상한 1,024 MiB</span></div>
    <div class="dial-worker-summary"><strong>합계 1.8 GiB</strong><strong>상한 임박 1개</strong></div>
    <h4>인스턴스별 메모리</h4>${meters}
    <h4>호스트 내 워커 비중</h4>
    ${rows([['전체 CPU 대비', '0.4 / 4코어 · 10%'], ['사용 중인 CPU 대비', '0.4 / 1.6코어 · 25%'],
      ['전체 RAM 대비', '1.8 / 8 GiB · 22.5%'], ['사용 중인 RAM 대비', '1.8 / 4 GiB · 45%']])}
    <div class="dial-detail-actions">
      ${cardLink('logs', '이 워커의 오류 보기 →')}
      ${button('simulate', '재시작 이벤트 모의 발생', 'class="dial-button"')}
    </div>
  </section>`;
}

export class Dashboard {
  constructor(root, {update, refresh, fullscreen, openExternal}) {
    this.root = root;
    this.update = update;
    this.refresh = refresh;
    this.fullscreen = fullscreen;
    this.openExternal = openExternal;
    this.pulsed = new Set();
    this.editing = false;
    this.expanded = false;
    root.innerHTML = `<div class="dial-dashboard"></div><dialog class="dial-peek" aria-labelledby="dial-peek-title"></dialog>
      <div class="dial-visually-hidden" role="status" data-announcement></div>`;
    this.overview = root.querySelector('.dial-dashboard');
    this.dialog = root.querySelector('.dial-peek');
    this.live = root.querySelector('[data-announcement]');

    root.addEventListener('click', event => this.handleClick(event));
    root.addEventListener('keydown', event => this.handleKeydown(event));
    root.addEventListener('dragstart', event => this.startDrag(event));
    root.addEventListener('dragover', event => this.dragOver(event));
    root.addEventListener('drop', event => this.drop(event));
    root.addEventListener('dragend', () => this.endDrag());
    this.dialog.addEventListener('cancel', event => {
      event.preventDefault();
      this.close();
    });
    this.dialog.addEventListener('pointerdown', event => {
      this.backdropStart = this.isBackdrop(event) ? event.pointerId : null;
    });
    this.dialog.addEventListener('click', event => {
      if (this.backdropStart === event.pointerId && this.isBackdrop(event)) this.close();
      this.backdropStart = null;
    });
  }

  render(env, repo, range) {
    const contextChanged = this.repo && (repo?.id !== this.repo.id || repo?.name !== this.repo.name || env?.name !== this.env?.name);
    if (contextChanged) {
      this.deferredRestore?.abort();
      this.close(false);
      this.editing = false;
    }
    this.env = env;
    this.repo = repo;
    this.range = range;
    this.renderOverview(!contextChanged);
    if (this.detail) this.renderDetail();
  }

  announce(message) {
    this.live.textContent = message;
  }

  renderOverview(keepRanks = true) {
    if (!this.env || !this.repo) {
      this.overview.innerHTML = '';
      return;
    }
    const {env, repo} = this;
    const demo = fixtureFor(repo, env);
    const cards = env.cards.filter(id => cardById.has(id) && !env.hidden.includes(id));
    const scope = !demo && cards.some(id => id === 'traffic' || id === 'latency') && httpScope(env.sources.http);
    const folds = keepRanks ? this.overview.querySelectorAll('details[data-rank]') : [];
    const focused = document.activeElement;
    const restore = focused instanceof HTMLButtonElement && this.overview.contains(focused)
      ? {...focused.dataset, className: focused.className} : null;
    this.overview.innerHTML = `<div class="dial-board-head">
      <h2 class="visually-hidden">운영 항목</h2>
      ${scope ? note(scope) : ''}
      ${button('toggle-layout', this.editing ? '완료' : '항목 편집', `class="dial-button" aria-pressed="${this.editing}"`)}
      </div>
      ${this.editing ? this.layoutEditor(cards) : ''}
      ${cards.length ? `<div class="dial-board">${cards.map(id => this.card(id, demo)).join('')}</div>` : `<div class="dial-board-empty">
        <h3>표시할 운영 항목이 없습니다</h3>
        ${button('dashboard-settings', Object.keys(env.sources).length ? '연결 확인 및 카드 선택' : '소스 연결', 'class="dial-button"')}
      </div>`}`;
    if (restore && !this.restoreFocus(restore, this.overview) && restore.action === 'pin') {
      this.overview.querySelector('[data-card="latency"] .dial-card-title')?.focus({preventScroll: true});
    }
    for (const fold of folds) {
      const next = this.overview.querySelector(`details[data-rank="${fold.dataset.rank}"]`);
      if (next) next.open = fold.open;
      if (fold.contains(focused)) {
        const target = next?.querySelector('summary') ?? this.overview.querySelector('[data-card="latency"] .dial-card-title');
        target?.focus({preventScroll: true});
      }
    }
  }

  layoutEditor(cards) {
    const {env, repo} = this;
    const available = [...cards.map(id => cardById.get(id)), ...CATALOG.filter(({id}) => !cards.includes(id))];
    return `<section class="dial-layout" aria-label="운영 항목 편집">
      ${note('드래그 또는 ↑·↓로 정렬하세요. 다시 표시한 카드는 맨 아래에 추가됩니다.')}
      <ul>${available.map(({id, title, description}) => {
        const index = cards.indexOf(id);
        const shown = index >= 0;
        const reason = cardAvailability(repo, env, id);
        return `<li ${shown ? `data-order-card="${id}"` : ''}>
          <div><strong>${escapeHtml(title)}</strong><small>${escapeHtml(shown ? description : reason || description)}</small></div>
          <div class="dial-layout-controls">${shown
            ? button('drag', '⋮⋮', `class="dial-drag" draggable="true" data-id="${id}" aria-label="${escapeHtml(title)} 순서 변경"`)
              + button('up', '↑', `class="dial-button" data-id="${id}" aria-label="${escapeHtml(title)} 위로 이동" ${index === 0 ? 'disabled' : ''}`)
              + button('down', '↓', `class="dial-button" data-id="${id}" aria-label="${escapeHtml(title)} 아래로 이동" ${index === cards.length - 1 ? 'disabled' : ''}`)
              + button('hide', '숨기기', `class="dial-button" data-id="${id}"`)
            : button('restore', reason ? '사용 불가' : '표시', `class="dial-button" data-id="${id}" ${reason ? 'disabled' : ''}`)}</div>
        </li>`;
      }).join('')}</ul></section>`;
  }

  card(id, demo) {
    const {title} = cardById.get(id);
    return `<article class="dial-card" data-card="${id}" ${this.editing ? `data-order-card="${id}"` : ''}>
      <h3><button type="button" class="dial-card-title" data-action="detail" data-id="${id}" aria-label="${escapeHtml(title)} 상세">
        ${escapeHtml(title)}<span aria-hidden="true">→</span></button></h3>
      ${this.cardContent(id, demo, false)}
    </article>`;
  }

  cardContent(id, demo, detailed) {
    const {env, repo, range} = this;
    const reason = cardAvailability(repo, env, id);
    if (reason && !['host', 'traffic', 'latency', 'routes'].includes(id)) return note(reason);
    switch (id) {
      case 'workers': {
        if (detailed) return workerDetail(env, this.detail);
        const restarts = workerRestarts(env);
        const key = `${repo.id ?? repo.name}:${env.name}:${restarts}`;
        const shouldPulse = !this.pulsed.has(key) && !env.muted.includes(id) && !env.dismissed.includes(`workers:restart:${restarts}`);
        if (shouldPulse) this.pulsed.add(key);
        return workerCard(env, shouldPulse);
      }
      case 'release': return releaseCard(demo, detailed);
      case 'memory': return memoryCard(demo, range, detailed);
      case 'host': return hostCard(env, demo, range, detailed);
      case 'latency':
      case 'traffic':
      case 'routes': return apiCard(env, demo, id, range, detailed);
      case 'logs': return logsCard(demo, range, detailed, detailed ? this.detail : null);
      case 'changes': return changesCard(env, demo, detailed);
      default: return '';
    }
  }

  isBackdrop(event) {
    if (event.target !== this.dialog) return false;
    const bounds = this.dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom;
  }

  open(id, trigger) {
    if (!cardById.has(id)) return;
    if (!this.detail) {
      this.deferredRestore?.abort();
      this.trigger = trigger;
      this.triggerData = {...trigger.dataset, className: trigger.className};
      this.scrollAtOpen = {left: window.scrollX, top: window.scrollY};
      this.dialog.style.removeProperty('height');
      this.detail = {id, worker: SIMULATED_WORKER, workerRange: this.range};
      this.renderDetail();
      this.dialog.showModal();
    } else {
      this.detail = {...this.detail, from: this.detail.id, id};
      this.renderDetail();
    }
    this.dialog.querySelector('.dial-peek-scroll').scrollTop = 0;
    this.dialog.querySelector('[data-action="close-detail"]').focus({preventScroll: true});
  }

  renderDetail() {
    const {detail, dialog, repo, env} = this;
    const panel = dialog.querySelector('.dial-peek-scroll');
    const focus = document.activeElement;
    const restore = focus instanceof HTMLButtonElement && dialog.contains(focus) ? {...focus.dataset} : null;
    const scrollTop = panel?.scrollTop ?? 0;
    const demo = fixtureFor(repo, env);
    dialog.dataset.detail = detail.id;
    const title = detail.id === 'workers' && demo === fixtureData.store ? '워커 인스턴스 3개' : cardById.get(detail.id).title;
    dialog.innerHTML = `<header class="dial-peek-toolbar"><div>
      ${detail.from ? button('back-detail', '이전', 'class="dial-button"') : ''}</div><div>
      ${button('fullscreen', this.expanded ? '원래 크기' : '전체화면', `class="dial-button" aria-pressed="${this.expanded}"`)}
      ${button('close-detail', '× 닫기', 'class="dial-button"')}
    </div></header>
    <div class="dial-peek-scroll">
      <p class="dial-note">${escapeHtml(repo.name)} / ${escapeHtml(env.name || 'Production')}${demo ? ' · 모의 데이터' : ''}</p>
      <h3 id="dial-peek-title">${escapeHtml(title)}</h3>
      ${detail.id === 'workers' && demo === fixtureData.store ? note('store / worker · 15:00 KST') : ''}
      <div class="dial-peek-content">${this.cardContent(detail.id, demo, true)}</div>
    </div>`;
    dialog.querySelector('.dial-peek-scroll').scrollTop = scrollTop;
    if (restore && !this.restoreFocus(restore, dialog)) {
      const nextPin = restore.action === 'pin' && dialog.querySelector('[data-action="pin"]');
      (nextPin || dialog.querySelector('[data-action="close-detail"]')).focus({preventScroll: true});
    }
  }

  close(restore = true) {
    if (!this.detail) return;
    this.detail = null;
    const fullscreenChange = this.expanded ? this.setExpanded(false) : this.fullscreenChange;
    this.dialog.close();
    if (restore) {
      const {trigger, triggerData, scrollAtOpen} = this;
      const restoreOverview = () => {
        window.scrollTo({...scrollAtOpen, behavior: 'instant'});
        if (trigger?.isConnected) trigger.focus({preventScroll: true});
        else this.restoreFocus(triggerData, this.overview);
      };
      restoreOverview();
      if (fullscreenChange) this.restoreAfterFullscreen(fullscreenChange, restoreOverview);
    }
    this.trigger = null;
    this.triggerData = null;
  }

  restoreAfterFullscreen(transition, restoreOverview) {
    this.deferredRestore?.abort();
    const controller = new AbortController();
    this.deferredRestore = controller;
    const cancel = () => controller.abort();
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      document.addEventListener(type, cancel, {capture: true, passive: true, signal: controller.signal});
    }
    const range = this.range;
    void transition.then(() => requestAnimationFrame(() => {
      if (!controller.signal.aborted && range === this.range) restoreOverview();
      controller.abort();
      if (this.deferredRestore === controller) this.deferredRestore = null;
    }));
  }

  restoreFocus(data, container) {
    const target = [...container.querySelectorAll('button')].find(element =>
      !element.disabled
      && Object.entries(data).every(([key, value]) => key === 'className' ? element.className === value : element.dataset[key] === value));
    target?.focus({preventScroll: true});
    return Boolean(target);
  }

  setExpanded(expanded) {
    if (!this.fullscreen || this.expanded === expanded) return;
    this.expanded = expanded;
    this.dialog.classList.toggle('dial-fullscreen', expanded);
    if (this.detail) this.renderDetail();
    const transition = Promise.resolve().then(() => this.fullscreen(expanded))
      .then(nativeExpanded => {
        if (expanded && nativeExpanded === false && this.expanded) this.announce('창 크기로 상세를 확대했습니다.');
      })
      .catch(() => this.announce('전체화면 전환을 완료하지 못했습니다.'))
      .finally(() => {
        if (this.fullscreenChange === transition) this.fullscreenChange = null;
      });
    this.fullscreenChange = transition;
    return transition;
  }

  handleClick(event) {
    const control = event.target.closest('button');
    if (!control) {
      const card = event.target.closest('[data-card]');
      if (card && !event.target.closest('summary, a, input, select, textarea')) {
        this.open(card.dataset.card, card.querySelector('.dial-card-title'));
      }
      return;
    }
    if (!this.root.contains(control)) return;
    const {action, id, workerInstance, workerRange} = control.dataset;
    if (workerInstance) {
      this.detail.worker = workerInstance;
      this.renderDetail();
      return;
    }
    if (workerRange) {
      this.detail.workerRange = workerRange;
      this.renderDetail();
      return;
    }
    switch (action) {
      case 'detail': this.open(id, control); break;
      case 'back-detail':
        this.detail = {...this.detail, id: this.detail.from, from: undefined};
        this.renderDetail();
        this.dialog.querySelector('[data-action="close-detail"]').focus({preventScroll: true});
        break;
      case 'close-detail': this.close(); break;
      case 'fullscreen': void this.setExpanded(!this.expanded); break;
      case 'refresh':
        event.stopPropagation();
        void this.refresh();
        break;
      case 'open-source': {
        const url = this.env.readings?.[id]?.data?.sourceUrl;
        if (url) void this.openExternal?.(url);
        break;
      }
      case 'dashboard-settings':
        this.root.dispatchEvent(new CustomEvent('dial:settings', {bubbles: true, detail: {opener: control}}));
        break;
      case 'toggle-layout':
        this.editing = !this.editing;
        this.renderOverview();
        break;
      case 'up':
      case 'down': this.move(id, action === 'up' ? -1 : 1); break;
      case 'hide':
        this.update(env => { env.hidden = [...env.hidden, id]; });
        this.announce(`${cardById.get(id).title} 숨김`);
        break;
      case 'restore':
        this.update(env => {
          env.hidden = env.hidden.filter(item => item !== id);
          env.cards = [...env.cards.filter(item => item !== id), id];
        });
        this.announce(`${cardById.get(id).title} 표시`);
        break;
      case 'pin':
        this.update(env => { env.pins = env.pins.includes(id) ? env.pins.filter(item => item !== id) : [...env.pins, id]; });
        break;
      case 'dismiss':
        this.update(env => { env.dismissed = [...env.dismissed, id]; });
        this.announce('이번 알림을 닫았습니다.');
        this.overview.querySelector('.dial-warning')?.focus({preventScroll: true});
        break;
      case 'mute':
        this.update(env => { env.muted = env.muted.includes(id) ? env.muted.filter(item => item !== id) : [...env.muted, id]; });
        break;
      case 'simulate':
        this.update(env => { env.fixtureWorkerRestarts = workerRestarts(env) + 1; });
        this.announce('모의 워커 재시작 이벤트가 발생했습니다.');
        break;
      case 'mark-checked':
        this.update(env => { env.checkedAt = new Date().toISOString(); });
        this.announce('현재 시각을 확인 기준으로 저장했습니다.');
        break;
    }
  }

  handleKeydown(event) {
    const control = event.target.closest('[data-action="drag"]');
    if (!control || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    this.move(control.dataset.id, event.key === 'ArrowUp' ? -1 : 1);
  }

  move(id, direction) {
    const shown = this.env.cards.filter(item => !this.env.hidden.includes(item));
    const target = shown[shown.indexOf(id) + direction];
    if (target) this.moveTo(id, target, direction > 0);
  }

  moveTo(id, target, after) {
    if (id === target) return;
    this.update(env => {
      const cards = env.cards.filter(item => item !== id);
      const position = cards.indexOf(target);
      cards.splice(position + Number(after), 0, id);
      env.cards = cards;
    });
    this.announce(`${cardById.get(id).title} 순서 변경`);
    this.restoreFocus({action: 'drag', id}, this.overview);
  }

  startDrag(event) {
    const handle = event.target.closest('[data-action="drag"]');
    if (!handle || !event.dataTransfer) return;
    this.dragging = handle.dataset.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', this.dragging);
  }

  dragOver(event) {
    const target = event.target.closest('[data-order-card]');
    if (!this.dragging || !target) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (this.dropHint !== target) {
      this.dropHint?.classList.remove('dial-drop-target');
      this.dropHint = target;
      target.classList.add('dial-drop-target');
    }
  }

  drop(event) {
    const target = event.target.closest('[data-order-card]');
    if (!this.dragging || !target) return;
    event.preventDefault();
    const rect = target.getBoundingClientRect();
    this.moveTo(this.dragging, target.dataset.orderCard, event.clientY > rect.top + rect.height / 2);
    this.endDrag();
  }

  endDrag() {
    this.dragging = null;
    this.dropHint?.classList.remove('dial-drop-target');
    this.dropHint = null;
  }
}
