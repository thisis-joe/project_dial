import { cardAvailability, CATALOG } from './dashboard.js';
import { environment, ENVIRONMENTS, escapeHtml as h, readingResult, repositoryIdentity, SOURCE_KINDS, viewEnvironment } from './model.js';

const sourceDetails = {
  prometheus: ['Prometheus 호스트 자원', 'node_exporter에서 CPU와 RAM을 읽습니다.', 'https://metrics.example.com'],
  openapi: ['OpenAPI / Swagger', 'JSON 또는 YAML 명세에서 API 경로를 찾습니다.', 'https://api.example.com/openapi.json'],
  http: ['Prometheus HTTP 계측', '경로별 호출량과 응답시간 히스토그램을 읽습니다.', 'https://metrics.example.com']
};

const field = (name, title, value, placeholder = '', type = 'text') => `
  <label class="field">
    <span>${title}</span>
    <input name="${name}" data-testid="${name}" type="${type}" maxlength="1024"
      value="${h(value)}" placeholder="${h(placeholder)}" spellcheck="false" autocomplete="off">
  </label>`;

export class Setup {
  constructor(dialog, { onSave, onSource, repositories }) {
    this.dialog = dialog;
    this.onSave = onSave;
    this.onSource = onSource;
    this.repositories = repositories;
    dialog.addEventListener('submit', (event) => this.submit(event));
    dialog.addEventListener('click', (event) => this.click(event));
    dialog.addEventListener('input', (event) => this.input(event));
    dialog.addEventListener('cancel', (event) => {
      if (this.draft?.busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (!dialog.open) this.opener?.focus({ preventScroll: true });
    });
  }

  open(repo, env, range, opener) {
    if (this.dialog.open) return;
    this.dialog.replaceChildren();
    this.opener = opener;
    const current = env ?? environment('Production');
    this.draft = {
      repo,
      env: structuredClone(current),
      range,
      step: repo ? (repo.fixture && current.name === 'Production' ? 'cards' : 'sources') : 'repo',
      repository: repo?.repository ?? '',
      inputs: structuredClone(current.sources),
      cards: current.cards.filter((id) => !current.hidden.includes(id)),
      suggestCards: !current.cards.length && !current.hidden.length &&
        !Object.values(current.cache).some(readings => Object.values(readings).some(reading => reading.lastSuccessAt)),
      note: '',
      busy: false
    };
    this.render();
    this.dialog.showModal();
    this.focusStep();
  }

  focusStep() {
    const selector = this.draft.step === 'repo' ? '[name="repository"]' : '#setup-title';
    this.dialog.querySelector(selector)?.focus({ preventScroll: true });
    this.dialog.scrollTop = 0;
  }

  render() {
    const draft = this.draft;
    const expanded = new Set([...this.dialog.querySelectorAll('details[open]')].map((item) => item.dataset.source));
    const title = { repo: 'Git 저장소 등록', sources: '관측 소스 연결', cards: '개요에 표시할 카드' }[draft.step];
    this.dialog.innerHTML = `
      <div class="setup-bar">
        <div>
          <span class="setup-context">${h(draft.repo?.name ?? '새 저장소')}${draft.step === 'repo' ? '' : ' / ' + h(draft.env.name)}</span>
          <h2 id="setup-title" tabindex="-1">${title}</h2>
        </div>
        <button type="button" class="app-button" data-setup="cancel" ${draft.busy ? 'disabled' : ''}>닫기</button>
      </div>
      <form novalidate aria-busy="${draft.busy}">
        <fieldset ${draft.busy ? 'disabled' : ''}>
          <div class="setup-body">${this[draft.step + 'Fields']()}</div>
          <p class="setup-error" role="status" ${draft.note ? '' : 'hidden'}>${h(draft.note)}</p>
          <div class="setup-actions">${this.actions()}</div>
        </fieldset>
      </form>`;
    for (const source of this.dialog.querySelectorAll('details[data-source]')) {
      source.open = expanded.has(source.dataset.source);
    }
  }

  repoFields() {
    const draft = this.draft;
    return `
      <label class="field">
        <span>이름, 로컬 경로 또는 Git URL</span>
        <input name="repository" data-testid="repo-input" maxlength="500" placeholder="store-platform 또는 https://github.com/team/store-platform"
          value="${h(draft.repository)}" spellcheck="false" autocomplete="off" required>
      </label>
      <p id="repo-preview" class="field-note" aria-live="polite">${this.preview()}</p>
      <label class="field">
        <span>환경</span>
        <select name="environment">
          ${ENVIRONMENTS.map((name) => `<option${draft.env.name === name ? ' selected' : ''}>${name}</option>`).join('')}
        </select>
      </label>`;
  }

  preview() {
    const identity = repositoryIdentity(this.draft.repository);
    return identity ? h(identity.name) + ' 이름으로 표시됩니다.' : '';
  }

  sourceFields(kind) {
    const config = this.draft.inputs[kind] ?? {};
    const [title, description, placeholder] = sourceDetails[kind];
    const current = viewEnvironment(this.draft.env, this.draft.range).readings[kind];
    const isSameUrl = config.url && config.url === this.draft.env.sources[kind]?.url;
    const status = isSameUrl && current ? (current.error ?? '조회 확인됨') : '';
    return `
      <section class="source-fields" aria-labelledby="source-${kind}">
        <h3 id="source-${kind}">${title}</h3>
        <p class="field-note">${description}</p>
        ${field(kind + '-url', title + ' URL', config.url, placeholder, 'url')}
        ${kind === 'http' ? '<p class="field-note">기본 범위는 이 주소의 전체 데이터입니다. 같은 메서드와 경로의 요청을 합산하므로 공유 서버에서는 job 또는 instance로 범위를 좁히세요.</p>' : ''}
        ${kind === 'openapi' ? '' : `
          <details class="source-options" data-source="${kind}">
            <summary>${kind === 'http' ? '범위와 지표 설정' : '호스트 범위 설정'}</summary>
            <div class="source-option-grid">
              ${field(kind + '-job', 'job', config.job)}
              ${field(kind + '-instance', 'instance', config.instance)}
              ${kind === 'http' ? `
                ${field('http-metric', '히스토그램 이름', config.metric, 'http_request_duration_seconds')}
                ${field('http-methodLabel', '메서드 라벨', config.methodLabel, 'method')}
                ${field('http-routeLabel', '경로 라벨', config.routeLabel, 'route')}
                <label class="field">
                  <span>히스토그램 단위</span>
                  <select name="http-unit" data-testid="http-unit">
                    <option value="s">초 (s)</option>
                    <option value="ms"${config.unit === 'ms' ? ' selected' : ''}>밀리초 (ms)</option>
                  </select>
                </label>
              ` : ''}
            </div>
          </details>`}
        ${status ? `<p class="source-result" data-status="${current.status}">${h(status)}</p>` : ''}
      </section>`;
  }

  sourcesFields() {
    return `<p class="setup-intro">연결할 주소만 입력하세요. 소스는 운영 데이터를 읽기 전용으로 조회합니다.</p>
      <div class="setup-sources">${SOURCE_KINDS.map((kind) => this.sourceFields(kind)).join('')}</div>`;
  }

  cardsFields() {
    const draft = this.draft;
    const env = viewEnvironment(draft.env, draft.range);
    const repo = this.dashboardRepo();
    const issues = Object.entries(env.readings).filter(([, result]) => result.status === 'error');
    return `
      ${issues.length ? `<ul class="source-issues">${issues.map(([kind, result]) =>
        `<li><strong>${sourceDetails[kind][0]}</strong> ${h(result.error)}</li>`).join('')}</ul>` : ''}
      <div class="setup-card-list">${CATALOG.map(({ id, title, description }) => {
        const unavailable = cardAvailability(repo, env, id);
        return `<label class="card-choice">
          <input type="checkbox" name="cards" value="${id}" data-testid="card-select-${id}"
            ${draft.cards.includes(id) ? 'checked' : ''} ${unavailable ? 'disabled' : ''}
            aria-describedby="card-description-${id}">
          <span><strong>${h(title)}</strong><small id="card-description-${id}">${h(unavailable || description)}</small></span>
        </label>`;
      }).join('')}</div>`;
  }

  dashboardRepo() {
    const { repo, env } = this.draft;
    return repo.fixture && env.name !== 'Production' ? { ...repo, fixture: undefined } : repo;
  }

  actions() {
    const { step, busy, repo, env } = this.draft;
    if (step === 'repo') {
      return '<button type="submit" class="app-button primary" data-testid="repo-next">소스 연결</button>';
    }
    if (step === 'sources') {
      return `
        ${repo.id ? '' : '<button type="button" class="app-button" data-setup="back">이전</button><button type="button" class="app-button" data-setup="skip" data-testid="sources-skip">저장소만 추가</button>'}
        <button type="submit" class="app-button primary" data-testid="sources-check">${busy ? '조회 중…' : '연결 확인 및 카드 선택'}</button>`;
    }
    return `
      ${repo.fixture && env.name === 'Production' ? '' : '<button type="button" class="app-button" data-setup="back">연결 수정</button>'}
      <button type="submit" class="app-button primary" data-testid="save-repo">${busy ? '저장 중…' : repo.id ? '설정 저장' : '저장소 등록'}</button>`;
  }

  input(event) {
    const target = event.target;
    const draft = this.draft;
    if (target.name === 'repository') {
      draft.repository = target.value;
      this.dialog.querySelector('#repo-preview').innerHTML = this.preview();
    } else if (target.name === 'environment') {
      draft.env.name = target.value;
    } else if (target.name === 'cards') {
      draft.cards = draft.cards.filter((id) => id !== target.value);
      draft.env.hidden = draft.env.hidden.filter((id) => id !== target.value);
      if (target.checked) draft.cards.push(target.value);
      else draft.env.hidden.push(target.value);
    } else {
      const [kind, fieldName] = target.name?.split('-') ?? [];
      if (SOURCE_KINDS.includes(kind) && fieldName) {
        draft.inputs[kind] ??= {};
        draft.inputs[kind][fieldName] = target.value;
      }
    }
  }

  click(event) {
    const button = event.target.closest('[data-setup]');
    if (!button || this.draft.busy) return;
    if (button.dataset.setup === 'cancel') {
      this.dialog.close();
    } else if (button.dataset.setup === 'back') {
      this.draft.step = this.draft.step === 'sources' ? 'repo' : 'sources';
      this.draft.note = '';
      this.render();
      this.focusStep();
    } else if (button.dataset.setup === 'skip') {
      this.save(true);
    }
  }

  async submit(event) {
    event.preventDefault();
    const draft = this.draft;
    if (draft.busy) return;
    if (draft.step === 'repo') {
      const identity = repositoryIdentity(draft.repository);
      if (!identity) {
        this.showNote('저장소 이름, 로컬 경로 또는 Git URL을 확인해 주세요.');
        this.focusStep();
        return;
      }
      if (this.repositories().some((repo) => !repo.fixture && repo.repository === identity.repository)) {
        this.showNote('이미 등록된 저장소입니다.');
        this.focusStep();
        return;
      }
      draft.repo = identity;
      draft.step = 'sources';
      draft.note = '';
      this.render();
      this.focusStep();
    } else if (draft.step === 'sources') {
      await this.check();
    } else {
      await this.save(false);
    }
  }

  async check() {
    const draft = this.draft;
    draft.busy = true;
    draft.note = '';
    this.render();
    const results = await Promise.all(SOURCE_KINDS.map(async (kind) => {
      const config = draft.inputs[kind];
      if (!config?.url?.trim()) return [kind, null];
      try {
        return [kind, await this.onSource(kind, config, draft.range)];
      } catch {
        return [kind, { error: '소스를 조회할 수 없습니다. 다시 시도해 주세요.' }];
      }
    }));
    draft.busy = false;
    const invalid = results.find(([, result]) => result && !result.config);
    if (invalid) {
      this.showNote(sourceDetails[invalid[0]][0] + ' · ' + invalid[1].error);
      this.dialog.querySelector('[name="' + invalid[0] + '-url"]')?.focus();
      return;
    }
    const cache = draft.env.cache;
    cache[draft.range] ??= {};
    for (const [kind, result] of results) {
      const lastConfig = draft.env.sources[kind];
      if (JSON.stringify(result?.config) !== JSON.stringify(lastConfig)) {
        for (const readings of Object.values(cache)) delete readings[kind];
      }
      if (result) {
        draft.env.sources[kind] = result.config;
        draft.inputs[kind] = result.config;
        cache[draft.range][kind] = readingResult(result, cache[draft.range][kind]);
      } else {
        delete draft.env.sources[kind];
      }
    }
    if (draft.suggestCards) {
      const env = viewEnvironment(draft.env, draft.range);
      const repo = this.dashboardRepo();
      draft.cards = CATALOG.filter(({ id }) => !env.hidden.includes(id) && !cardAvailability(repo, env, id)).map(({ id }) => id);
    }
    draft.step = 'cards';
    this.render();
    this.focusStep();
  }

  async save(skip) {
    const draft = this.draft;
    draft.busy = true;
    draft.note = '';
    this.render();
    const env = skip ? environment(draft.env.name) : draft.env;
    if (!skip) {
      env.hidden = [...new Set([
        ...env.hidden.filter((id) => !draft.cards.includes(id)),
        ...env.cards.filter((id) => !draft.cards.includes(id))
      ])];
      env.cards = draft.cards;
    }
    try {
      await this.onSave(draft.repo, env);
      this.dialog.close();
    } catch {
      draft.busy = false;
      this.showNote('설정을 저장할 수 없습니다. 다시 시도해 주세요.');
    }
  }

  showNote(note) {
    this.draft.note = note;
    this.render();
  }
}
