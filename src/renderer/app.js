import { Dashboard, defaultCards } from './dashboard.js';
import { ENVIRONMENTS, escapeHtml as h, newRepository, readingResult, SOURCE_KINDS, viewEnvironment } from './model.js';
import { Setup } from './setup.js';

const { dial } = window;
const list = document.querySelector('#repo-list');
const heading = document.querySelector('#workspace-head');
const status = document.querySelector('#workspace-status');
const board = document.querySelector('#dashboard');
const setupDialog = document.querySelector('#setup');
const addButton = document.querySelector('[data-testid="add-repo"]');

let state = { version: 1, activeRepo: null, range: 'hour', repos: [] };
let saveError = '';
let writingSetup = false;
let ready = false;
const pending = new Set();
const sourceName = { prometheus: '서버 CPU·메모리', openapi: 'API 경로 목록', http: 'API 호출량·응답시간' };
const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
});

const activeRepo = () => state.repos.find((repo) => repo.id === state.activeRepo);
const activeEnv = () => {
  const repo = activeRepo();
  return repo?.environments[repo.activeEnv];
};
const contextRepo = (repo, env) => env.name === 'Production' ? repo : { ...repo, fixture: undefined };
const refreshKey = (repo, env, range) => [repo.id, env.name, range].join('/');

const dashboard = new Dashboard(board, {
  update(change) {
    const env = activeEnv();
    if (!env) return;
    change(env);
    renderDashboard();
    void persist();
  },
  refresh: () => refresh(),
  fullscreen: (enabled) => dial.fullscreen(enabled),
  openExternal: async (url) => {
    try {
      await dial.openExternal(url);
    } catch {
      saveError = '원본 주소를 열 수 없습니다.';
      renderStatus();
    }
  }
});

const setup = new Setup(setupDialog, {
  repositories: () => state.repos,
  onSource: (kind, config, range) => dial.readSource(kind, config, range),
  async onSave(draftRepo, env) {
    writingSetup = true;
    try {
      const next = structuredClone(state);
      let repo = next.repos.find(({ id }) => id === draftRepo.id);
      if (!repo) {
        repo = newRepository(draftRepo);
        next.repos.push(repo);
      }
      repo.activeEnv = env.name;
      repo.environments[env.name] = env;
      next.activeRepo = repo.id;
      await dial.save(next);
      state = next;
      saveError = '';
      render();
    } finally {
      writingSetup = false;
    }
  }
});

function render() {
  const focused = document.activeElement?.dataset;
  const repo = activeRepo();
  const env = activeEnv();
  const demoLoaded = state.repos.some((item) => item.fixture);
  list.innerHTML = state.repos.map((item) => `
    <button type="button" class="repo-link" data-action="repo" data-id="${h(item.id)}"
      aria-pressed="${item.id === state.activeRepo}">
      ${h(item.name)}${item.fixture ? '<small>예시</small>' : ''}
    </button>`).join('');
  if (repo && env) {
    const configured = SOURCE_KINDS.some((source) => env.sources[source]);
    heading.innerHTML = `
      <div class="project-heading">
        <div class="project-identity">
          <h1>${h(repo.name)}</h1>
          <label class="environment-label">
            <span class="visually-hidden">환경</span>
            <select data-testid="env-select" id="environment-select">
              ${ENVIRONMENTS.map((name) => `<option${name === env.name ? ' selected' : ''}>${name}</option>`).join('')}
            </select>
          </label>
          ${repo.fixture && env.name === 'Production' ? '<span class="demo-label">예시 데이터</span>' : ''}
        </div>
        <div class="project-actions">
          <div class="range-picker" role="group" aria-label="조회 기간">
            <button type="button" data-action="range" data-range="hour" data-testid="global-hour" aria-pressed="${state.range === 'hour'}">최근 1시간</button>
            <button type="button" data-action="range" data-range="day" data-testid="global-day" aria-pressed="${state.range === 'day'}">24시간</button>
          </div>
          ${configured ? '<button type="button" class="app-button" data-action="refresh" data-testid="refresh" title="보고 있는 저장소와 환경을 1분마다 자동 조회합니다.">새로고침</button>' : ''}
          <button type="button" class="app-button" data-action="settings" data-testid="settings">${repo.fixture && env.name === 'Production' ? '카드 선택' : '연결 설정'}</button>
          ${demoLoaded ? '' : '<button type="button" class="app-button quiet" data-action="demo" data-testid="demo-load">예시 저장소 추가</button>'}
        </div>
      </div>`;
  } else {
    heading.innerHTML = `
      <section class="welcome">
        <h1>저장소 운영 현황</h1>
        <p>Git 저장소를 추가한 뒤 Prometheus나 OpenAPI를 연결하세요.</p>
        <button type="button" class="app-button quiet" data-action="demo" data-testid="demo-load">예시 저장소 추가</button>
      </section>`;
  }
  renderStatus();
  renderDashboard();
  if (document.activeElement === document.body && focused) {
    const replacement = [...document.querySelectorAll('[data-action], [data-testid="env-select"]')].find((el) =>
      focused.testid ? el.dataset.testid === focused.testid :
        focused.id && el.dataset.id === focused.id);
    replacement?.focus({ preventScroll: true });
  }
}

function renderDashboard() {
  const repo = activeRepo();
  const env = activeEnv();
  board.hidden = !repo;
  if (repo && env) dashboard.render(viewEnvironment(env, state.range), contextRepo(repo, env), state.range);
}

function renderStatus() {
  const repo = activeRepo();
  const env = activeEnv();
  const cache = env ? viewEnvironment(env, state.range).readings : {};
  const busy = env && pending.has(refreshKey(repo, env, state.range));
  const issues = Object.entries(cache).filter(([, reading]) => reading.status === 'error');
  status.innerHTML = saveError ? `<p class="status-error">${h(saveError)}</p>` : '';
  if (busy) status.insertAdjacentHTML('beforeend', '<p class="visually-hidden">데이터를 불러오는 중…</p>');
  for (const [kind, reading] of issues) {
    const last = reading.lastSuccessAt && time.format(new Date(reading.lastSuccessAt)) + ' KST';
    status.insertAdjacentHTML('beforeend', `<p class="status-error"><strong>${h(sourceName[kind])}</strong> · ${h(reading.error)}
      ${last ? '<span>마지막 성공 ' + h(last) + '</span>' : ''}</p>`);
  }
  const refreshButton = heading.querySelector('[data-action="refresh"]');
  if (refreshButton) {
    refreshButton.setAttribute('aria-busy', Boolean(busy));
    refreshButton.textContent = busy ? '조회 중…' : '새로고침';
  }
}

async function persist() {
  try {
    await dial.save(state);
    if (saveError) {
      saveError = '';
      renderStatus();
    }
  } catch {
    saveError = '설정을 저장할 수 없습니다. 사용 가능한 디스크 공간과 권한을 확인해 주세요.';
    renderStatus();
  }
}

async function refresh() {
  const repo = activeRepo();
  const env = activeEnv();
  if (!env || writingSetup) return;
  const range = state.range;
  const key = refreshKey(repo, env, range);
  if (pending.has(key)) return;
  const requests = Object.entries(env.sources);
  if (!requests.length) return;
  pending.add(key);
  renderStatus();
  await Promise.all(requests.map(async ([kind, config]) => {
    let result;
    try {
      result = await dial.readSource(kind, config, range);
    } catch {
      result = { error: '데이터를 불러오지 못했습니다. 다시 시도해 주세요.' };
    }
    const current = state.repos.find((item) => item.id === repo.id)?.environments[env.name];
    if (current !== env || current.sources[kind] !== config || writingSetup) return;
    env.cache[range] ??= {};
    env.cache[range][kind] = readingResult(result, env.cache[range][kind]);
    if (env === activeEnv() && range === state.range) {
      renderDashboard();
      renderStatus();
    }
  }));
  pending.delete(key);
  renderStatus();
  if (!writingSetup) await persist();
}

function selectRepo(id) {
  if (id === state.activeRepo) return;
  state.activeRepo = id;
  render();
  void persist();
  void refresh();
}

function loadDemo() {
  for (const [fixture, name] of [['store', 'store-platform'], ['content', 'content-hub']]) {
    const item = newRepository({ name, repository: name }, fixture);
    if (state.repos.some(({ id }) => id === item.id)) continue;
    const env = item.environments.Production;
    env.cards = defaultCards(item, env);
    state.repos.push(item);
  }
  selectRepo('demo-store');
}

document.addEventListener('click', (event) => {
  if (!ready) return;
  const button = event.target.closest('button[data-action]');
  switch (button?.dataset.action) {
    case 'add-repo':
      setup.open(null, null, state.range, button);
      break;
    case 'repo':
      selectRepo(button.dataset.id);
      break;
    case 'range':
      if (state.range === button.dataset.range) break;
      state.range = button.dataset.range;
      render();
      void persist();
      void refresh();
      break;
    case 'settings':
      setup.open(activeRepo(), activeEnv(), state.range, button);
      break;
    case 'refresh':
      void refresh();
      break;
    case 'demo':
      loadDemo();
      break;
  }
});
document.addEventListener('change', (event) => {
  if (event.target.id !== 'environment-select') return;
  activeRepo().activeEnv = event.target.value;
  render();
  void persist();
  void refresh();
});
board.addEventListener('dial:settings', (event) => {
  setup.open(activeRepo(), activeEnv(), state.range, event.detail?.opener ?? document.activeElement);
});

addButton.disabled = true;
try {
  const saved = await dial.load();
  if (saved?.version === 1 && Array.isArray(saved.repos)) state = saved;
  ready = true;
  addButton.disabled = false;
  render();
  void refresh();
  setInterval(() => {
    if (!document.hidden && !setupDialog.open) void refresh();
  }, 60_000);
} catch {
  saveError = '저장된 설정을 열 수 없습니다. 앱을 다시 열거나 로컬 설정 파일을 확인해 주세요.';
  renderStatus();
}
