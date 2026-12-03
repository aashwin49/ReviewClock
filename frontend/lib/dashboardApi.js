function normalizeApiBase(value) {
  return String(value || '').trim().replace(/\/+$/, '').replace(/\/api$/i, '');
}
const API_BASE = normalizeApiBase(window.REVIEWCLOCK_API_BASE || import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL);
const WEBHOOK_BASE = normalizeApiBase(window.REVIEWCLOCK_WEBHOOK_BASE || import.meta.env.VITE_WEBHOOK_BASE_URL || import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_PROXY_TARGET);
const MOCK = window.REVIEWCLOCK_MOCK === true || new URLSearchParams(location.search).get('mock') === '1';

const ACCESS_TOKEN_KEY = 'reviewclockToken';
const REFRESH_TOKEN_KEY = 'reviewclockRefreshToken';
const accessToken = () => window.REVIEWCLOCK_TOKEN || sessionStorage.getItem(ACCESS_TOKEN_KEY) || '';
const refreshToken = () => window.REVIEWCLOCK_REFRESH_TOKEN || localStorage.getItem(REFRESH_TOKEN_KEY) || '';

function storeTokens({ token, accessToken: nextAccess, refreshToken: nextRefresh } = {}) {
  const access = nextAccess || token;
  if (access) sessionStorage.setItem(ACCESS_TOKEN_KEY, access);
  if (nextRefresh) localStorage.setItem(REFRESH_TOKEN_KEY, nextRefresh);
}

function clearTokens() {
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

function tokenNeedsRefresh(jwt, skewSeconds = 45) {
  try {
    const encoded = String(jwt || '').split('.')[1];
    if (!encoded) return true;
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    if (typeof payload.exp !== 'number') return true;
    return payload.exp <= Math.floor(Date.now() / 1000) + skewSeconds;
  } catch {
    return true;
  }
}

let refreshPromise = null;
const authLostListeners = new Set();
function notifyAuthLost() {
  for (const listener of authLostListeners) listener();
}

async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  const currentRefresh = refreshToken();
  if (!currentRefresh) {
    clearTokens();
    notifyAuthLost();
    return null;
  }
  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: currentRefresh })
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && (body?.accessToken || body?.token)) {
        storeTokens(body);
        return body.accessToken || body.token;
      }
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        clearTokens();
        notifyAuthLost();
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'ApiError'; this.status = status; }
}

async function request(path, options = {}) {
  const skipRefresh = options.skipRefresh || path.startsWith('/api/auth/');
  if (!skipRefresh && !window.REVIEWCLOCK_TOKEN && refreshToken() && (!accessToken() || tokenNeedsRefresh(accessToken()))) {
    await refreshAccessToken();
  }

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), 12000);
  const method = options.method || 'GET';
  try {
    const bearer = accessToken();
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...options.headers
      }
    });
    if (response.status === 401 && !options._retried && !skipRefresh && !window.REVIEWCLOCK_TOKEN && refreshToken()) {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abortFromCaller);
      const refreshed = await refreshAccessToken();
      if (refreshed) return request(path, { ...options, _retried: true });
    }
    const contentType = response.headers.get('content-type') || '';
    const body = response.status === 204 ? null : contentType.includes('application/json')
      ? await response.json().catch(() => ({}))
      : null;
    if (!response.ok) {
      const detail = body?.error || body?.message;
      const message = response.status >= 500
        ? `Server error (${response.status}) for ${method} ${path}${detail ? `: ${detail}` : ''}`
        : detail || (response.status === 401
        ? 'Authentication required. Please sign in and try again.'
        : response.status === 404
          ? `API route not found: ${method} ${path}. Check that the configured backend URL points to the ReviewClock API.`
          : `Request to ${path} failed (${response.status})`);
      throw new ApiError(message, response.status);
    }
    return body;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error.name === 'AbortError') throw new ApiError(`Request timed out: ${method} ${path} exceeded 12 seconds.`);
    if (error instanceof ApiError) throw error;
    const cause = error?.message ? ` (${error.message})` : '';
    throw new ApiError(`Network request failed before receiving an HTTP response: ${method} ${path}${cause}. Check the configured API URL, backend reachability, TLS, and browser CORS.`);
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abortFromCaller); }
}

const unwrap = value => value?.data ?? value;
const mapSource = raw => ({ id: raw.id || raw._id, repo: raw.repo || raw.repoFullName, webhookUrl: raw.webhookUrl, secret: raw.secret, status: raw.status || 'waiting', stalledThresholdMinutes: raw.stalledThresholdMinutes || 1440 });
function publicWebhookUrl(value) {
  if (!value || !WEBHOOK_BASE) return value;
  try {
    const url = new URL(value);
    if (['localhost', '127.0.0.1', '0.0.0.0'].includes(url.hostname)) {
      const base = new URL(WEBHOOK_BASE);
      url.protocol = base.protocol;
      url.host = base.host;
      return url.toString();
    }
  } catch {}
  return value;
}
const PR_STATES = { Draft: 'draft', 'Awaiting review': 'awaiting_review', 'Changes requested': 'changes_requested', Approved: 'approved', Merged: 'merged' };
const mapPR = raw => ({ id: String(raw.id || raw._id || ''), sourceId: raw.sourceId, repo: raw.repo || '', number: raw.number ?? raw.prNumber, title: raw.title || 'Untitled pull request', summary: raw.summary || raw.facts?.summary || '', author: typeof raw.author === 'string' ? { login: raw.author } : raw.author || { login: 'Unknown' }, state: PR_STATES[raw.displayState || raw.derived?.state] || raw.state || 'awaiting_review', waitingOn: raw.derived?.waitingOn || raw.waitingOn, waitingSince: raw.derived?.waitingSince || raw.waitingSince || raw.updatedAt, stalled: Boolean(raw.derived?.stalled ?? raw.stalled), readyAt: raw.readyAt, firstReviewAt: raw.firstReviewAt });
const mapDelivery = raw => ({ id: String(raw.id || raw._id), sourceId: raw.sourceId || '', sourceRepo: raw.sourceRepo || '', deliveryId: raw.deliveryId || raw.deliveryID, event: raw.event, status: raw.status === 'duplicate' ? 'duplicate' : raw.status, error: raw.error || '', receivedAt: raw.receivedAt, signatureVerified: raw.signatureVerified ?? null });
async function getPages(path, signal) {
  const results = [];
  let page = 1;
  let pageCount = 1;
  do {
    const response = await request(`${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=100`, { signal });
    results.push(...(unwrap(response) || []));
    pageCount = response.pagination?.pages || 1;
    page += 1;
  } while (page <= pageCount);
  return results;
}
const now = Date.now();
/** @type {import('../types/dashboard').PullRequest[]} */
export const mockPRs = [
  { id: 'mock-pr-151', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 151, title: 'Add rate limiting to webhook endpoint', summary: 'Throttle bursts per installation before events reach the inbox.', author: { login: 'rohanm' }, state: 'draft', waitingSince: new Date(now - 2 * 3600000).toISOString(), stalled: false },
  { id: 'mock-pr-149', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 149, title: 'Refactor SSE reconnect logic', summary: 'Backoff with jitter and cleaner Last-Event-ID resume.', author: { login: 'aashwin49' }, state: 'draft', waitingSince: new Date(now - 3 * 3600000).toISOString(), stalled: false },
  { id: 'mock-pr-145', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 145, title: 'Add delivery-ID unique index', author: { login: 'benm' }, state: 'awaiting_review', waitingOn: 'aashwin49', waitingSince: new Date(now - 9 * 3600000).toISOString(), stalled: false },
  { id: 'mock-pr-138', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 138, title: 'Fix out-of-order review events', author: { login: 'aashwin49' }, state: 'changes_requested', waitingSince: new Date(now - 31 * 3600000).toISOString(), stalled: true },
  { id: 'mock-pr-124', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 124, title: 'Handle review dismissed events', author: { login: 'meera-k' }, state: 'changes_requested', waitingSince: new Date(now - 5 * 3600000).toISOString(), stalled: false },
  { id: 'mock-pr-131', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 131, title: 'CI run tests on push', author: { login: 'GitHub Actions' }, state: 'approved', waitingSince: new Date(now - 1 * 3600000).toISOString(), stalled: false },
  { id: 'mock-pr-128', sourceId: 'mock-source', repo: 'aashwin49/ReviewClock', number: 128, title: 'Inbox consumer backoff', author: { login: 'Rohan M.' }, state: 'merged', waitingSince: new Date(now - 1 * 3600000).toISOString(), stalled: false }
];
/** @type {import('../types/dashboard').Delivery[]} */
export const mockDeliveries = Array.from({ length: 8 }, (_, i) => ({ id: `mock-row-${i}`, sourceId: 'mock-source', sourceRepo: 'aashwin49/ReviewClock', deliveryId: `8f3c2a1e-b94d-4c11-a0d3-${String(i).padStart(12, '0')}`, event: ['pull_request.opened', 'pull_request.synchronize', 'pull_request.ready_for_review', 'pull_request_review.submitted'][i % 4], status: ['processed', 'duplicate', 'failed', 'processed'][i % 4], error: i % 4 === 2 ? 'Simulated payload validation error' : '', receivedAt: new Date(now - i * 4200000).toISOString(), signatureVerified: true }));

export const api = {
  hasSession() {
    return Boolean(accessToken() || refreshToken());
  },
  currentToken() {
    return accessToken() || refreshToken();
  },
  clearTokens,
  onAuthLost(listener) {
    authLostListeners.add(listener);
    return () => authLostListeners.delete(listener);
  },
  async authenticate(mode, email, password) {
    const result = await request(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password }) });
    if (!result?.accessToken && !result?.token) throw new ApiError('Authentication response did not include an access token.');
    storeTokens(result);
    return result.user;
  },
  async refresh() {
    return refreshAccessToken();
  },
  async logout() {
    const currentRefresh = refreshToken();
    clearTokens();
    if (!MOCK && currentRefresh) {
      await fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: currentRefresh })
      }).catch(() => {});
    }
  },
  async me(signal) {
    if (MOCK) return { id: 'mock-user', email: 'aashwin49@example.com' };
    const result = await request('/api/me', { signal });
    return result?.user || null;
  },
  async sources(signal) {
    if (MOCK) return [{ id: 'mock-source', repo: 'aashwin49/ReviewClock', status: 'connected', stalledThresholdMinutes: 1440 }];
    return (unwrap(await request('/api/sources', { signal })) || []).map(mapSource);
  },
  async connect(repo) {
    if (MOCK) return { ...mapSource({ id: 'mock-source', repo, status: 'waiting', webhookUrl: `${location.origin}/hooks/github/mock-endpoint`, secret: 'mock_secret_once' }) };
    const result = await request('/api/sources', { method: 'POST', body: JSON.stringify({ repoFullName: repo }) });
    return mapSource({ ...unwrap(result), webhookUrl: publicWebhookUrl(result.connect?.payloadUrl), secret: result.connect?.secret });
  },
  async source(id, signal) { if (MOCK) return { id, repo: 'aashwin49/ReviewClock', status: 'waiting' }; return mapSource(await request(`/api/sources/${encodeURIComponent(id)}`, { signal }).then(unwrap)); },
  async updateSource(id, stalledThresholdMinutes) {
    if (MOCK) return { id, repo: 'aashwin49/ReviewClock', status: 'connected', stalledThresholdMinutes };
    return mapSource(unwrap(await request(`/api/sources/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ stalledThresholdMinutes }) })));
  },
  async prs(signal) { if (MOCK) return mockPRs; return (await getPages('/api/prs', signal)).filter(raw => (raw.displayState || raw.derived?.state) !== 'Closed').map(mapPR); },
  async pr(identifier, signal, knownPR) {
    if (MOCK) {
      const found = mockPRs.find(pr => pr.id === String(identifier) || pr.number === Number(identifier));
      return found ? { pr: found, verdicts: [], events: [] } : null;
    }
    const pr = knownPR || (await this.prs(signal)).find(item => item.id === String(identifier) || item.number === Number(identifier));
    if (!pr) return null;
    if (!pr.id) return { pr, verdicts: [], events: [] };
    const raw = unwrap(await request(`/api/prs/${encodeURIComponent(pr.id)}`, { signal }));
    return { pr: mapPR(raw.pullRequest || raw.pr || pr), verdicts: (raw.reviewerVerdicts || raw.verdicts || []).map(v => ({ reviewer: v.reviewer, state: String(v.verdict || v.state || '').toLowerCase(), submittedAt: v.submittedAt })), events: (raw.timeline || raw.events || []).map(e => ({ id: e.id || e.deliveryId || `${e.event}-${e.at}`, type: mapEvent(e), actor: e.actor, occurredAt: e.at || e.occurredAt, detail: e.summary || e.detail })) };
  },
  async deliveries(signal) {
    if (MOCK) return mockDeliveries;
    const sources = unwrap(await request('/api/sources', { signal })) || [];
    const rows = await Promise.all(sources.map(async s => {
      const list = await getPages(`/api/sources/${encodeURIComponent(s.id || s._id)}/deliveries`, signal);
      return list.map(row => ({ ...row, sourceRepo: s.repoFullName || s.repo || '' }));
    }));
    return rows.flat().map(mapDelivery).sort((a, b) => new Date(b.receivedAt || 0) - new Date(a.receivedAt || 0));
  },
  async reprocess(id) {
    if (MOCK) throw new ApiError('Retry is unavailable in fixture mode.', 404);
    return unwrap(await request(`/api/deliveries/${encodeURIComponent(id)}/reprocess`, { method: 'POST' }));
  },
  async streamTicket() {
    return request('/api/stream-ticket', { method: 'POST', body: '{}' });
  },
  streamUrl(ticket, lastEventId = 0) { return `${API_BASE}/api/stream?ticket=${encodeURIComponent(ticket)}&lastEventId=${encodeURIComponent(lastEventId)}`; }
};
function mapEvent(e) {
  if (e.event === 'pull_request_review') {
    if (e.action === 'dismissed') return 'review_dismissed';
    const summary = String(e.summary || '').toLowerCase();
    if (summary.includes('approved')) return 'approved';
    if (summary.includes('changes_requested') || summary.includes('changes requested')) return 'changes_requested';
    return 'review_submitted';
  }
  return ({ opened: 'opened', ready_for_review: 'ready_for_review', review_requested: 'review_requested', synchronize: 'synchronize', closed: 'closed' })[e.action] || 'opened';
}
