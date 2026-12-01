export const ENVIRONMENTS = ['Production', 'Staging', 'Local'];
export const SOURCE_KINDS = ['prometheus', 'openapi', 'http'];

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

export function repositoryIdentity(input) {
  let value = String(input ?? '').trim();
  if (!value || value.length > 500 || /[\x00-\x1f\x7f]/.test(value)) return null;

  const isUrl = value.includes('://');
  let location = value.replace(/\\/g, '/').replace(/\/+$/, '');
  if (isUrl) {
    try {
      const url = new URL(value);
      if (!['https:', 'http:', 'ssh:'].includes(url.protocol) || !url.hostname || url.password ||
          (url.username && url.protocol !== 'ssh:')) return null;
      const segments = url.pathname.split('/-/')[0].split('/').filter(Boolean);
      if (['github.com', 'www.github.com'].includes(url.hostname)) {
        if (segments.length < 2) return null;
        segments.length = 2;
      }
      url.pathname = '/' + segments.join('/');
      url.search = '';
      url.hash = '';
      value = url.href;
      location = url.pathname;
    } catch {
      return null;
    }
  } else if (/^[^@\s]+@[^:/\s]+:/.test(location)) {
    location = location.slice(location.indexOf(':') + 1);
  }

  try {
    const filename = location.split('/').pop();
    const name = (isUrl ? decodeURIComponent(filename) : filename).replace(/\.git$/i, '').trim();
    if (!name || ['.', '..'].includes(name) || /[/\\:?#\[\]<>\x00-\x1f\x7f]/.test(name)) return null;
    return { name, repository: value };
  } catch {
    return null;
  }
}

export function environment(name) {
  return {
    name,
    sources: {},
    cache: {},
    cards: [],
    hidden: [],
    pins: [],
    muted: [],
    dismissed: [],
    checkedAt: null
  };
}

export function newRepository(identity, fixture) {
  const id = fixture ? 'demo-' + fixture : crypto.randomUUID();
  return {
    ...identity,
    id,
    ...(fixture ? { fixture } : {}),
    activeEnv: 'Production',
    environments: Object.fromEntries(ENVIRONMENTS.map((name) => [name, environment(name)]))
  };
}

export function viewEnvironment(env, range) {
  const readings = { ...env.cache[range] };
  const alternate = env.cache[range === 'hour' ? 'day' : 'hour'];
  for (const kind of ['prometheus', 'openapi']) {
    const current = readings[kind];
    const previous = alternate?.[kind];
    if (!previous?.data || current?.data && current.lastSuccessAt >= previous.lastSuccessAt) continue;
    let data = previous.data;
    if (kind === 'prometheus') {
      const { hosts, observedAt, sourceUrl } = data;
      data = {
        hosts: hosts.map(({ instance, job, cpuPercent, memory, observedAt }) =>
          ({ instance, job, cpuPercent, memory, observedAt })),
        observedAt, sourceUrl
      };
    }
    readings[kind] = { ...(current ?? previous), data, lastSuccessAt: previous.lastSuccessAt };
  }
  return { ...env, readings };
}

export function readingResult(result, previous) {
  if (result.error) return { ...previous, status: 'error', error: result.error };
  return { status: 'ok', data: result.data, lastSuccessAt: new Date().toISOString() };
}
