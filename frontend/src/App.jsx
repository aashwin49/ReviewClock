import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Clock3, Copy, ExternalLink, FileText, GitPullRequest, LayoutDashboard, List, Menu, Moon, Plus, Search, Settings, ShieldCheck, Sun, X } from 'lucide-react';
import { api, mockDeliveries, mockPRs } from '../lib/dashboardApi.js';
import { createStreamCursor } from '../lib/streamCursor.js';
import { applyActivityToPRs, groupSourcesByRepo, recalculateStalledForSource, sourceOptionLabel, waitingLabel } from '../lib/dashboardState.js';

const STATES = ['draft', 'awaiting_review', 'changes_requested', 'approved', 'merged'];
const LABELS = { draft: 'Draft', awaiting_review: 'Awaiting review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Done' };
const EVENT_LABELS = { opened: 'Opened PR', ready_for_review: 'Marked ready for review', review_requested: 'Review requested', review_submitted: 'Review submitted', review_dismissed: 'Review dismissed', approved: 'Approved', changes_requested: 'Requested changes', synchronize: 'New commits pushed', closed: 'Closed', merged: 'Merged' };
const MOCK = window.REVIEWCLOCK_MOCK === true || new URLSearchParams(location.search).get('mock') === '1';
const WAIT_HINT_MS = 60000;
const glyph = { clock: Clock3, grid: LayoutDashboard, list: List, settings: Settings, doc: BookOpen, search: Search, moon: Moon, sun: Sun, plus: Plus, shield: ShieldCheck, menu: Menu, close: X, pr: GitPullRequest, file: FileText, chevron: ChevronDown, copy: Copy, check: Check, external: ExternalLink };
function Icon({ name, size = 16, ...props }) { const Component = glyph[name] || FileText; return <Component size={size} strokeWidth={1.8} aria-hidden="true" {...props} />; }
const initial = name => (name || '?').split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';
const age = date => date ? Math.max(0, (Date.now() - new Date(date).getTime()) / 3600000) : 0;
const esc = value => String(value ?? '');
const getRoute = () => location.pathname.replace(/\/$/, '') || '/dashboard';
const hasAuthToken = () => api.hasSession();

function useRoute() {
  const [route, setRoute] = useState(getRoute);
  useEffect(() => { const change = () => setRoute(getRoute()); addEventListener('popstate', change); return () => removeEventListener('popstate', change); }, []);
  const navigate = useCallback(path => { history.pushState({ reviewClockRoute: true }, '', path); setRoute(path); }, []);
  const back = useCallback(() => { if (history.state?.reviewClockRoute) history.back(); else { history.pushState({ reviewClockRoute: true }, '', '/dashboard'); setRoute('/dashboard'); } }, []);
  return [route, navigate, back];
}

function Avatar({ name, tiny = false }) { return <span className={`avatar${tiny ? ' tiny' : ''}`}>{initial(name)}</span>; }
function Button({ children, primary = false, small = false, className = '', type = 'button', ...props }) {
  return <button type={type} className={`button${primary ? ' primary' : ''}${small ? ' small' : ''}${className ? ` ${className}` : ''}`} {...props}>{children}</button>;
}
function StatusChip({ children, status = '' }) { return <span className={`chip ${status}`}>{children}</span>; }

function AgeChip({ pr }) {
  if (pr.state === 'approved') return <StatusChip status="green">Approved</StatusChip>;
  if (pr.state === 'merged') return <StatusChip status="blue">Done</StatusChip>;
  const elapsed = Math.floor(age(pr.waitingSince));
  if (pr.stalled) return <StatusChip status="orange">{elapsed}h · Stalled</StatusChip>;
  if (elapsed < 8) return <StatusChip status="green">{elapsed}h · Fresh</StatusChip>;
  if (elapsed < 24) return <StatusChip status="amber">{elapsed}h · Aging</StatusChip>;
  return <StatusChip status="rose">{elapsed}h waiting</StatusChip>;
}

function durationLabel(start, end) {
  if (!start || !end) return null;
  const totalMinutes = Math.max(0, Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`].filter(Boolean).join(' ');
}

function PRCard({ pr, navigate }) {
  const author = pr.author?.login || 'Unknown author';
  const waiting = waitingLabel(pr);
  const prRoute = `/dashboard/prs/${encodeURIComponent(pr.id || pr.number)}`;
  return <a className={`pr-card${pr.stalled ? ' stalled' : ''}`} href={prRoute} onClick={event => { event.preventDefault(); window.reviewClockOrigin = event.currentTarget; navigate(prRoute); }}>
    <div className="card-top"><span className="pr-number">#{pr.number}</span><AgeChip pr={pr} /></div>
    <h3>{esc(pr.title)}</h3>{pr.summary && <p className="pr-summary">{esc(pr.summary)}</p>}
    <div className="card-footer"><span className="author"><Avatar name={author} tiny />{author}</span><span className="waiting">{waiting}</span></div>
    {pr.state === 'merged' && pr.firstReviewAt && <div className="first-review">First review in <b>{durationLabel(pr.readyAt || pr.createdAt, pr.firstReviewAt) || '—'}</b></div>}
  </a>;
}

function Sidebar({ active, deliveries, navigate, mobile = false, onClose }) {
  const processed = deliveries.filter(row => row.status === 'processed').length;
  const failed = deliveries.filter(row => row.status === 'failed').length;
  const health = deliveries.length ? `${Math.round(processed / deliveries.length * 100)}% processed, ${failed} failed` : 'Waiting for delivery data';
  return <aside className={`sidebar${mobile ? ' mobile-open' : ''}`} aria-label={mobile ? 'Mobile navigation' : 'Sidebar navigation'}>
    <div className="brand-row">
      <a className="brand" href="/dashboard" onClick={event => { event.preventDefault(); navigate('/dashboard'); }}><span className="brand-mark"><Icon name="clock" size={19} /></span><span>ReviewClock</span></a>
      {mobile && <button type="button" className="icon-button mobile-close" aria-label="Close navigation" onClick={onClose}><Icon name="close" size={15} /></button>}
    </div>
    <div className="side-label">Section</div><nav aria-label="Primary navigation">
      <a className={`nav-link${active === 'board' ? ' selected' : ''}`} href="/dashboard" onClick={event => { event.preventDefault(); navigate('/dashboard'); }}><span><Icon name="grid" /></span>Live Board</a>
      <a className={`nav-link${active === 'deliveries' ? ' selected' : ''}`} href="/dashboard/deliveries" onClick={event => { event.preventDefault(); navigate('/dashboard/deliveries'); }}><span><Icon name="list" /></span>Deliveries Log</a>
      <a className={`nav-link${active === 'settings' ? ' selected' : ''}`} href="/dashboard/settings" onClick={event => { event.preventDefault(); navigate('/dashboard/settings'); }}><span><Icon name="settings" /></span>Team Settings</a>
    </nav><div className="side-label help-label">Help</div><a className={`nav-link${active === 'help' ? ' selected' : ''}`} href="/dashboard/help" onClick={event => { event.preventDefault(); navigate('/dashboard/help'); }}><span><Icon name="doc" /></span>Documentation / API</a>
    <section className="health-card"><div className="health-icon"><Icon name="shield" size={22} /></div><strong>Webhook health</strong><span>{health}</span><button type="button" className="health-button" onClick={() => navigate('/dashboard/deliveries')}>View deliveries</button></section>
  </aside>;
}

function CopyCode({ text, label = 'Copy snippet' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch {}
  };
  return <span className="code-copy-inline"><code>{text}</code><button type="button" className="copy-id" onClick={copy} aria-label={label}>{copied ? '✓' : '⧉'}</button></span>;
}

function HelpPage() {
  return <><PageHeader kicker="Help" title="Documentation / API" summary="How to connect GitHub and how ReviewClock’s API works." />
    <div className="info-grid">
      <section className="panel info-panel"><h2>Connect GitHub</h2><ol className="steps"><li>Deploy the backend at a public HTTPS URL. For local development, you can expose localhost with <CopyCode text="cloudflared tunnel --url http://localhost:3000" label="Copy tunnel command" />.</li><li>Set backend <code>API_BASE_URL</code> to the public backend origin before connecting a repository. In production, use the stable Render service URL.</li><li>In ReviewClock choose <b>Connect Repository</b>, then copy the generated Payload URL and Secret.</li><li>In GitHub open <b>Settings → Webhooks → Add webhook</b>. Use the copied URL and secret, choose <code>application/json</code>, and subscribe to <b>Pull requests</b> and <b>Pull request reviews</b>.</li><li>Save. GitHub sends a ping automatically. ReviewClock marks the source connected when that signed ping arrives.</li></ol><p className="subtle">The URL is unique per repository and ends in <CopyCode text="/hooks/github/<endpointId>" label="Copy webhook path pattern" />. For local GitHub webhook development, keep your tunnel running because temporary trycloudflare hostnames can change.</p></section>
      <section className="panel info-panel"><h2>API endpoints</h2><p className="subtle">All <code>/api</code> endpoints except auth and stream access require a 15-minute ReviewClock bearer access token.</p><div className="api-list"><div><code>POST /api/auth/register</code><span>Create an account and issue access + refresh tokens.</span></div><div><code>POST /api/auth/login</code><span>Get a 15-minute access token and 7-day refresh token.</span></div><div><code>POST /api/auth/refresh</code><span>Rotate a refresh token for a fresh token pair.</span></div><div><code>POST /api/auth/logout</code><span>Revoke the current refresh token.</span></div><div><code>GET /api/me</code><span>Read the current account.</span></div><div><code>GET, POST /api/sources</code><span>List sources or connect a repository.</span></div><div><code>GET /api/prs</code><span>List tracked pull requests.</span></div><div><code>GET /api/prs/:id</code><span>Read pull request details and review timeline.</span></div><div><code>GET /api/sources/:id/deliveries</code><span>List webhook deliveries.</span></div><div><code>POST /api/stream-ticket</code><span>Issue a short-lived ticket for live updates.</span></div><div><code>GET /api/stream?ticket=…</code><span>Subscribe to Server-Sent Events.</span></div><div><code>POST /hooks/github/:endpointId</code><span>GitHub webhook receiver; validates <code>X-Hub-Signature-256</code>.</span></div></div></section>
      <section className="panel info-panel"><h2>Troubleshooting</h2><ul className="steps"><li><b>Failed to connect to host:</b> check that the configured backend URL points to the API and check <code>/healthz</code> on that public host. For local development, make sure any tunnel forwards to backend port 3000, not Vite port 5173.</li><li><b>502 while the backend is down:</b> that webhook did not reach ReviewClock or MongoDB. Restore the backend and, for local development, its tunnel. Then in GitHub open <b>Settings → Webhooks → Recent Deliveries</b> and choose <b>Redeliver</b> for the failed attempt. GitHub does not automatically retry failed deliveries.</li><li><b>Ping rejected:</b> make sure the copied URL and secret belong to the same ReviewClock source.</li><li><b>No new PR:</b> confirm GitHub webhook has a successful delivery for the pull request event and check Deliveries Log.</li><li><b>Live indicator reconnecting:</b> confirm the API is reachable and sign in again if the session expired. SSE catch-up replays activity already stored in ReviewClock; it cannot recover a webhook GitHub could not deliver.</li></ul></section>
    </div>
  </>;
}

function TeamSettingsPage({ view, setView, sources, selectedSourceId, onSelectSource, onThresholdChange, onSignOut }) {
  const selectedSource = selectedSourceId ? sources.find(source => source.id === selectedSourceId) : null;
  const fallbackThreshold = selectedSource?.stalledThresholdMinutes || sources[0]?.stalledThresholdMinutes || Number(localStorage.getItem('reviewclock-default-threshold')) || 1440;
  const [threshold, setThreshold] = useState(fallbackThreshold);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setThreshold(selectedSource?.stalledThresholdMinutes || sources[0]?.stalledThresholdMinutes || Number(localStorage.getItem('reviewclock-default-threshold')) || 1440);
  }, [selectedSourceId, selectedSource?.stalledThresholdMinutes, sources]);

  const save = async () => {
    const minutes = Number(threshold);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      setMessage('Choose a whole number from 1 to 43200 minutes.');
      return;
    }
    setSaving(true);
    setMessage('');
    localStorage.setItem('reviewclock-default-threshold', String(minutes));
    try {
      const targetIds = selectedSourceId ? [selectedSourceId] : sources.map(item => item.id);
      if (targetIds.length) {
        const result = await onThresholdChange(targetIds, minutes);
        if (result && !result.ok) {
          setMessage(result.error || 'Could not save stalled threshold.');
          return;
        }
      }
      setMessage('Settings saved.');
    } finally {
      setSaving(false);
    }
  };

  return <><PageHeader kicker="Settings" title="Team Settings" summary="Manage your board defaults and current session." />
    <div className="settings-grid"><section className="panel info-panel"><h2>Board defaults</h2>
      <label className="setting-row"><span>Default board view</span><select value={view} onChange={event => { setView(event.target.value); localStorage.setItem('reviewclock-board-view', event.target.value); }}><option value="all">All PRs</option><option value="mine">My PRs</option><option value="waiting">Waiting on me</option></select></label>
      <label className="setting-row"><span>Repository</span><select value={selectedSourceId} onChange={event => onSelectSource(event.target.value)}><option value="">{sources.length ? 'All repositories' : 'No repository connected'}</option>{sources.map(item => <option key={item.id} value={item.id}>{sourceOptionLabel(item, sources)}</option>)}</select></label>
      <label className="setting-row"><span>Stalled threshold (minutes)</span><input type="number" min="1" max="43200" value={threshold} onChange={event => { setThreshold(event.target.value); setMessage(''); }} /></label>
      <div className="settings-actions"><Button primary disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save settings'}</Button><p className="subtle" role="status">{message}</p></div>
    </section>
      <section className="panel info-panel"><h2>Session</h2><p className="subtle">Sign out on this device. You can sign back in from any protected dashboard action.</p><Button onClick={onSignOut}>Sign out</Button></section></div>
  </>;
}

function ThemeSwitch() {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('reviewclock-theme');
    return saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  });
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return <button type="button" className="icon-button" aria-label="Switch theme" onClick={() => setTheme(value => { const next = value === 'dark' ? 'light' : 'dark'; localStorage.setItem('reviewclock-theme', next); return next; })}><Icon name={theme === 'dark' ? 'moon' : 'sun'} size={16} /></button>;
}

function TopBar({ navigate, search, setSearch, repoName, liveStatus, userHandle, repoGroups, selectedRepo, onSelectRepo, onOpenAuth, onSignOut, menuOpen, setMenuOpen }) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = event => { if (menuRef.current && !menuRef.current.contains(event.target)) setAccountMenuOpen(false); };
    const onKeyDown = event => { if (event.key === 'Escape') setAccountMenuOpen(false); };
    addEventListener('mousedown', onPointerDown);
    addEventListener('keydown', onKeyDown);
    return () => { removeEventListener('mousedown', onPointerDown); removeEventListener('keydown', onKeyDown); };
  }, [accountMenuOpen]);

  return <header className="topbar">
    <button type="button" className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}><Icon name="menu" size={16} /></button>
    <div className="mobile-brand"><span className="brand-mark"><Icon name="clock" size={18} /></span><b>ReviewClock</b></div>
    {userHandle ? <div className="identity-wrap" ref={menuRef}>
      <button type="button" className="identity identity-button" aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(v => !v)} title="Workspace and account menu">
        <Avatar name={userHandle} />
        <span><b>{userHandle}</b><small>{selectedRepo || repoName || 'No repository connected'}</small></span>
        <span className="chev">⌄</span>
      </button>
      {accountMenuOpen && <div className="identity-menu panel" role="menu" aria-label="Workspace and account menu">
        {repoGroups.length > 0 && <>
          <div className="menu-section-label">Repository filter</div>
          <button type="button" role="menuitem" className={`menu-item${!selectedRepo ? ' active' : ''}`} onClick={() => { onSelectRepo(''); setAccountMenuOpen(false); navigate('/dashboard'); }}>All repositories</button>
          {repoGroups.map(group => <button type="button" role="menuitem" key={group.key} className={`menu-item${selectedRepo.toLowerCase() === group.key ? ' active' : ''}`} onClick={() => { onSelectRepo(group.repo); setAccountMenuOpen(false); navigate('/dashboard'); }}>{group.repo}</button>)}
          <div className="menu-divider" />
        </>}
        <button type="button" role="menuitem" className="menu-item" onClick={() => { setAccountMenuOpen(false); navigate('/dashboard/connect'); }}>Connect Repository</button>
        <button type="button" role="menuitem" className="menu-item" onClick={() => { setAccountMenuOpen(false); navigate('/dashboard/settings'); }}>Team Settings</button>
        <button type="button" role="menuitem" className="menu-item danger" onClick={() => { setAccountMenuOpen(false); onSignOut(); }}>Sign out</button>
      </div>}
    </div> : <div className="identity-guest"><Button small primary onClick={onOpenAuth}>Sign in</Button></div>}
    <label className="search"><span><Icon name="search" size={16} /></span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search PRs, authors, delivery IDs…" aria-label="Search pull requests, authors, delivery IDs" /></label>
    <div className={`connection ${liveStatus}`} aria-live="polite"><i></i><b>{liveStatus === 'live' ? 'Live' : liveStatus === 'reconnecting' ? 'Reconnecting' : 'Offline'}</b><span>{liveStatus === 'live' ? 'Updates enabled' : liveStatus === 'reconnecting' ? 'Waiting for connection' : 'Not connected'}</span></div>
    <ThemeSwitch />
    {userHandle && <button type="button" className="user-avatar" aria-label="Open team settings" title="Team Settings" onClick={() => navigate('/dashboard/settings')}>{initial(userHandle)}</button>}
  </header>;
}

function AppShell({ children, active, deliveries, navigate, search, setSearch, repoName, liveStatus, userHandle, repoGroups, selectedRepo, onSelectRepo, onOpenAuth, onSignOut }) {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = event => { if (event.key === 'Escape') setMenuOpen(false); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return <div className="ambient">
    <div className="frame">
      <Sidebar active={active} deliveries={deliveries} navigate={navigate} />
      <div className="workspace">
        <TopBar navigate={navigate} search={search} setSearch={setSearch} repoName={repoName} liveStatus={liveStatus} userHandle={userHandle} repoGroups={repoGroups} selectedRepo={selectedRepo} onSelectRepo={onSelectRepo} onOpenAuth={onOpenAuth} onSignOut={onSignOut} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
        <main className="main">{children}</main>
      </div>
    </div>
    {menuOpen && <div className="mobile-nav-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setMenuOpen(false); }}>
      <Sidebar active={active} deliveries={deliveries} navigate={path => { setMenuOpen(false); navigate(path); }} mobile onClose={() => setMenuOpen(false)} />
    </div>}
  </div>;
}

function PageHeader({ kicker, title, summary, action }) { return <div className="page-header"><div><div className="eyebrow">{kicker}</div><h1>{title}</h1><p className="subtitle">{summary}</p></div>{action}</div>; }
function SkeletonBoard() { return <div className="board-scroll"><div className="board-columns">{STATES.map(state => <section className="column" key={state}><header className="column-heading"><span className={`dot dot-${state}`} /><b>{LABELS[state]}</b><span className="count">—</span></header><div className="skeleton"/><div className="skeleton"/></section>)}</div></div>; }

function Board({ prs, loading, error, onRetry, view, setView, navigate, search, sources, selectedRepo, onSelectRepo, onThresholdChange, userHandle, authenticated, onOpenAuth }) {
  const repoGroups = useMemo(() => groupSourcesByRepo(sources), [sources]);
  const activeGroup = useMemo(() => (selectedRepo ? repoGroups.find(g => g.key === selectedRepo.toLowerCase()) : null) || repoGroups[0] || null, [repoGroups, selectedRepo]);
  const [threshold, setThreshold] = useState(activeGroup?.primarySource?.stalledThresholdMinutes || 1440);
  const [thresholdStatus, setThresholdStatus] = useState('');

  useEffect(() => {
    setThreshold(activeGroup?.primarySource?.stalledThresholdMinutes || 1440);
    setThresholdStatus('');
  }, [activeGroup?.key, activeGroup?.primarySource?.stalledThresholdMinutes]);

  const applyThreshold = async event => {
    if (event?.preventDefault) event.preventDefault();
    const minutes = Number(threshold);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      setThresholdStatus('Enter a whole number from 1 to 43200.');
      return;
    }
    const targetIds = selectedRepo && activeGroup ? activeGroup.sourceIds : sources.map(s => s.id);
    if (!targetIds.length) return;
    setThresholdStatus('');
    const result = await onThresholdChange(targetIds, minutes);
    if (result && !result.ok) setThresholdStatus(result.error || 'Could not update threshold.');
    else setThresholdStatus(`Updated (${minutes}m)`);
  };

  const repoFiltered = selectedRepo ? prs.filter(pr => (pr.repo || '').toLowerCase() === selectedRepo.toLowerCase()) : prs;
  const viewFiltered = view === 'mine'
    ? repoFiltered.filter(pr => userHandle && pr.author?.login?.toLowerCase().includes(userHandle.toLowerCase()))
    : view === 'waiting'
      ? repoFiltered.filter(pr => userHandle && pr.waitingOn?.toLowerCase() === userHandle.toLowerCase())
      : repoFiltered;
  const filtered = viewFiltered.filter(pr => !search || `${pr.number} ${pr.title} ${pr.summary} ${pr.repo} ${pr.author?.login} ${pr.waitingOn || ''}`.toLowerCase().includes(search.toLowerCase()));

  const open = filtered.filter(pr => pr.state !== 'merged').length;
  const awaiting = filtered.filter(pr => pr.state === 'awaiting_review');
  const average = awaiting.length ? awaiting.reduce((sum, pr) => sum + age(pr.waitingSince), 0) / awaiting.length : 0;
  const summary = `${open} Open PRs · Avg. time to review ${Math.floor(average)}h ${Math.round((average % 1) * 60)}m · ${filtered.filter(pr => pr.stalled).length} Stalled`;
  const countLabel = `${filtered.length} ${filtered.length === 1 ? 'pull request' : 'pull requests'}`;

  return <>
    <PageHeader kicker="Live board" title="Pull Requests" summary={summary} action={<Button primary aria-label="Connect Repository" onClick={() => navigate('/dashboard/connect')}><Icon name="plus" /><span className="button-label">Connect Repository</span></Button>} />
    {sources.length > 0 && <form className="threshold-settings" onSubmit={applyThreshold}>
      <label htmlFor="threshold-minutes">Stalled after</label>
      <input id="threshold-minutes" type="number" min="1" max="43200" value={threshold} onChange={event => { setThreshold(event.target.value); setThresholdStatus(''); }} onBlur={applyThreshold} />
      <span>minutes</span>
      <Button small type="submit">Apply</Button>
      {thresholdStatus && <span className="threshold-status" role="status">{thresholdStatus}</span>}
    </form>}
    <div className="board-toolbar">
      <div className="toolbar-controls">
        <div className="segmented"><button type="button" className={view === 'all' ? 'active' : ''} onClick={() => setView('all')}>All PRs</button><button type="button" className={view === 'mine' ? 'active' : ''} onClick={() => setView('mine')}>My PRs</button><button type="button" className={view === 'waiting' ? 'active' : ''} onClick={() => setView('waiting')}>Waiting on me</button></div>
        {repoGroups.length > 0 && <select id="board-repo-filter" className="repo-filter" aria-label="Filter by repository" value={selectedRepo} onChange={event => onSelectRepo(event.target.value)}>
          <option value="">All repositories</option>
          {repoGroups.map(group => <option key={group.key} value={group.repo}>{group.repo}</option>)}
        </select>}
      </div>
      <span className="data-note">{countLabel}</span>
    </div>
    {loading ? <SkeletonBoard /> : error ? <div className="empty"><h2>{authenticated ? 'Could not load the board' : 'Sign in to load your board'}</h2><p>{error}</p><div className="empty-actions">{!authenticated && <Button primary onClick={onOpenAuth}>Sign in</Button>}<Button onClick={onRetry}>Retry</Button></div></div> : !prs.length ? <div className="empty"><span className="empty-icon"><Icon name="pr" size={28} /></span><h2>No pull requests yet</h2><p>Connect a GitHub repository to see review activity here.</p><Button primary onClick={() => navigate('/dashboard/connect')}><Icon name="plus" /> Connect Repository</Button></div> : !filtered.length ? <div className="empty"><h2>No matching pull requests</h2><p>Try a different repository, search query, or board view.</p></div> : <div className="board-scroll" tabIndex="0" aria-label="Pull request workflow board"><div className="board-columns">{STATES.map(state => <BoardColumn key={state} state={state} prs={filtered.filter(pr => pr.state === state)} navigate={navigate} />)}</div></div>}
  </>;
}

function BoardColumn({ state, prs, navigate }) {
  const [expanded, setExpanded] = useState(false);
  return <section className={`column${expanded ? ' expanded' : ''}`}><button type="button" className="column-heading" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><span className={`dot dot-${state}`} /><b>{LABELS[state]}</b><span className="count">{prs.length}</span></button><div className="cards">{prs.map(pr => <PRCard key={pr.id || `${pr.sourceId}:${pr.number}`} pr={pr} navigate={navigate} />)}</div></section>;
}

function AuthDialog({ onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async event => {
    event.preventDefault(); setBusy(true); setError('');
    try { const signedInUser = await api.authenticate(mode, email.trim(), password); onAuthenticated(signedInUser); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return <div className="drawer-backdrop auth-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="panel auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-heading">
      <button type="button" className="icon-button auth-close" aria-label="Close sign in dialog" onClick={onClose}>×</button>
      <div className="eyebrow">ReviewClock account</div>
      <h2 id="auth-heading">{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
      <p className="subtle">{mode === 'login' ? 'Sign in to connect repositories and load your dashboard data.' : 'Create a ReviewClock account to connect repositories and track pull requests.'}</p>
      <form onSubmit={submit}>
        <label htmlFor="auth-email">Email</label>
        <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} />
        <label htmlFor="auth-password">Password</label>
        <input id="auth-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 12 : undefined} required value={password} onChange={event => setPassword(event.target.value)} />
        <span className="form-error" role="alert">{error}</span>
        <Button primary type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</Button>
      </form>
      <button type="button" className="auth-mode" onClick={() => { setMode(value => value === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'New to ReviewClock? Create an account' : 'Already registered? Sign in'}</button>
    </section>
  </div>;
}

function ConnectPage({ source, setSource, setRepoName, onBoardOpen, onUnauthorized, authEpoch, navigate }) {
  const [repo, setRepo] = useState(''); const [error, setError] = useState(''); const [submitting, setSubmitting] = useState(false); const [revealed, setRevealed] = useState(false); const [copied, setCopied] = useState(''); const [showWaitingHint, setShowWaitingHint] = useState(false);
  useEffect(() => {
    if (!source?.id || source.status === 'connected') return;
    const timer = setInterval(async () => { try { const updated = await api.source(source.id); setSource(current => ({ ...current, ...updated, webhookUrl: current?.webhookUrl, secret: current?.secret })); } catch {} }, 4000);
    const hintTimer = setTimeout(() => setShowWaitingHint(true), WAIT_HINT_MS);
    return () => { clearInterval(timer); clearTimeout(hintTimer); setShowWaitingHint(false); };
  }, [source?.id, source?.status, setSource]);
  const [pendingRepo, setPendingRepo] = useState('');
  const connectRepo = async value => {
    setSubmitting(true); setError('');
    try { const connected = await api.connect(value); setRepoName(connected.repo); setSource({ ...connected, revealed: false }); setPendingRepo(''); onBoardOpen(); }
    catch (e) { if (e.status === 401) { setPendingRepo(value); setError('Sign in to connect this repository.'); onUnauthorized(); } else setError(e.status === 409 ? 'This repository is already connected.' : e.message); }
    finally { setSubmitting(false); }
  };
  useEffect(() => { if (authEpoch > 0 && pendingRepo && !source) connectRepo(pendingRepo); }, [authEpoch]);
  const submit = async event => {
    event.preventDefault(); setError('');
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim())) { setError('Use the format owner/repository.'); return; }
    await connectRepo(repo.trim());
  };
  const copy = async (key, value) => { try { await navigator.clipboard.writeText(value); setCopied(key); setTimeout(() => setCopied(''), 1400); } catch { setError('Could not copy to clipboard.'); } };
  const content = source ? <section className="panel credentials"><div className="success-mark">✓</div><h2>Webhook credentials</h2><p className="subtle">Your webhook is ready. The secret is shown once.</p>
    <div className="credential-row"><label>Payload URL</label><div><code>{source.webhookUrl}</code><button type="button" className="copy" onClick={() => copy('url', source.webhookUrl)}>{copied === 'url' ? 'Copied' : 'Copy'}</button></div></div>
    <div className="credential-row"><label>Secret</label><div><code>{revealed ? source.secret : '•'.repeat(24)}</code><button type="button" className="copy" onClick={() => setRevealed(value => !value)}>{revealed ? 'Hide' : 'Reveal'}</button><button type="button" className="copy" onClick={() => copy('secret', source.secret)}>{copied === 'secret' ? 'Copied' : 'Copy'}</button></div></div>
    <ol className="steps"><li>Open repository <b>Settings → Webhooks → Add webhook</b>.</li><li>Paste the Payload URL and set Content type to <code>application/json</code>.</li><li>Paste the Secret. Select <b>Pull requests</b> and <b>Pull request reviews</b>.</li><li>Save the webhook and wait for GitHub’s ping.</li></ol>
    <p className="connection-state" aria-live="polite"><i className={source.status === 'connected' ? 'connected' : ''} />{source.status === 'connected' ? 'Connected' : 'Waiting for first ping'}</p>
    <div className="connect-actions">{source.status === 'connected' ? <Button primary onClick={() => { onBoardOpen(); navigate('/dashboard'); }}>Open board</Button> : showWaitingHint && <p className="subtle">Still waiting? Check Recent Deliveries in your GitHub webhook settings.</p>}<Button onClick={() => navigate('/dashboard')}>Back to board</Button></div>
  </section> : <section className="panel connect-form"><div className="form-icon"><Icon name="plus" /></div><h2>Connect a repository</h2><p className="subtle">Enter the repository you want ReviewClock to monitor.</p><form onSubmit={submit}><label htmlFor="repo">Repository</label><input id="repo" value={repo} onChange={event => setRepo(event.target.value)} placeholder="aashwin49/ReviewClock" autoComplete="off" required /><span className="form-error" role="alert">{error}</span><div className="connect-actions"><Button primary type="submit" disabled={submitting}>{submitting ? 'Connecting…' : 'Connect'}</Button><Button onClick={() => navigate('/dashboard')}>Cancel</Button></div></form><p className="subtle auth-hint">Authorization uses the current ReviewClock session.</p></section>;
  return <div className="connect-layout"><PageHeader kicker="GitHub integration" title="Connect repository" summary="Add a repository to start tracking pull request reviews." action={<Button onClick={() => navigate('/dashboard')}>Back to board</Button>} />{content}</div>;
}

function DeliveryDetailDrawer({ row, onClose, onReprocess }) {
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  const retry = async () => {
    setRetrying(true);
    try { await onReprocess(row.id); setRetryMessage('Queued'); }
    catch { setRetryMessage('Unavailable'); }
    finally { setRetrying(false); }
  };
  const timestamp = row.receivedAt ? `${new Date(row.receivedAt).toISOString().replace('T', ' ').slice(0, 19)} UTC` : '—';
  return <div className="drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="drawer" role="dialog" aria-modal="true" aria-label="Delivery details">
      <button type="button" className="icon-button close" onClick={onClose} aria-label="Close delivery details">×</button>
      <div className="eyebrow">Webhook delivery</div>
      <h2>{row.event || 'Unknown event'}</h2>
      <div className="detail-author"><StatusChip status={row.status}>{row.status}</StatusChip><span className="timestamp">{timestamp}</span></div>
      <section className="detail-section">
        <h3>Metadata</h3>
        <div className="delivery-meta">
          <div><span>Delivery ID</span><code>{row.deliveryId || '—'}</code></div>
          <div><span>Repository</span><b>{row.sourceRepo || '—'}</b></div>
          <div><span>Signature</span><span>{row.signatureVerified === true ? 'Verified' : row.signatureVerified === false ? 'Failed' : 'Not recorded'}</span></div>
        </div>
      </section>
      <section className="detail-section">
        <h3>Processing error</h3>
        <p className="subtle">{row.error || 'No processing errors recorded.'}</p>
        {row.status === 'failed' && <div className="connect-actions"><Button primary small disabled={retrying} onClick={retry}>{retrying ? 'Retrying…' : retryMessage || 'Reprocess'}</Button></div>}
      </section>
    </aside>
  </div>;
}

function DeliveryRow({ row, onReprocess, onSelect }) {
  const [copied, setCopied] = useState(false); const [retrying, setRetrying] = useState(false); const [retryMessage, setRetryMessage] = useState('');
  const copy = async event => { event.stopPropagation(); try { await navigator.clipboard.writeText(row.deliveryId || ''); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch {} };
  const retry = async event => { event.stopPropagation(); setRetrying(true); try { await onReprocess(row.id); setRetryMessage('Queued'); } catch { setRetryMessage('Unavailable'); } finally { setRetrying(false); } };
  const timestamp = row.receivedAt ? `${new Date(row.receivedAt).toISOString().replace('T', ' ').slice(0, 19)} UTC` : '—';
  return <tr className="delivery-row-clickable" onClick={() => onSelect(row)}>
    <td><div className="delivery-id" title={row.deliveryId}><code>{row.deliveryId || '—'}</code>{row.signatureVerified && <span className="verified" title="Signature verified">✓</span>}<button type="button" className="copy-id" onClick={copy} aria-label="Copy delivery ID">{copied ? '✓' : '⧉'}</button></div>{row.sourceRepo && <div className="delivery-repo">{row.sourceRepo}</div>}</td>
    <td>{row.event || '—'}</td>
    <td><StatusChip status={row.status}>{row.status}</StatusChip></td>
    <td className="timestamp">{timestamp}</td>
    <td>{row.status === 'failed' ? <Button small disabled={retrying} onClick={retry}>{retrying ? 'Retrying…' : retryMessage || 'Reprocess'}</Button> : <button type="button" className="copy-id" onClick={event => { event.stopPropagation(); onSelect(row); }}>Details</button>}</td>
  </tr>;
}

function DeliveriesPage({ deliveries, search, onReprocess }) {
  const [filter, setFilter] = useState('all');
  const [rows, setRows] = useState(deliveries);
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  useEffect(() => setRows(deliveries), [deliveries]);
  const filtered = rows.filter(row => (filter === 'all' || row.status === filter) && (!search || `${row.deliveryId} ${row.event} ${row.status} ${row.sourceRepo || ''}`.toLowerCase().includes(search.toLowerCase())));
  const processed = rows.filter(row => row.status === 'processed').length;
  const failed = rows.filter(row => row.status === 'failed').length;
  const summary = `${rows.length.toLocaleString()} received · ${rows.length ? Math.round(processed / rows.length * 100) : 0}% processed · ${failed} failed`;
  const reprocess = async id => { await api.reprocess(id); await onReprocess(); };
  const activeSelected = selectedDelivery ? rows.find(r => r.id === selectedDelivery.id) || selectedDelivery : null;
  const emptyHint = rows.length ? (search ? 'Try another search query or status filter.' : 'Try another status filter.') : 'Webhook deliveries will appear here after GitHub sends events.';

  return <><PageHeader kicker="Webhooks" title="Deliveries Log" summary={summary} /><div className="delivery-toolbar"><div className="segmented">{['all', 'received', 'processing', 'processed', 'failed', 'ignored'].map(value => <button type="button" key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div><span className="data-note">Times shown in UTC</span></div>
    <div className="table-wrap">{filtered.length ? <table><thead><tr><th>Delivery ID</th><th>Event</th><th>Status</th><th>Timestamp</th><th>Action</th></tr></thead><tbody>{filtered.map(row => <DeliveryRow key={row.id} row={row} onReprocess={reprocess} onSelect={setSelectedDelivery} />)}</tbody></table> : <div className="empty compact"><span className="empty-icon"><Icon name="list" size={28} /></span><h2>{rows.length ? 'No matching deliveries' : 'No deliveries yet'}</h2><p>{emptyHint}</p></div>}</div>
    {activeSelected && <DeliveryDetailDrawer row={activeSelected} onClose={() => setSelectedDelivery(null)} onReprocess={reprocess} />}
  </>;
}

function DetailDrawer({ identifier, back, knownPR }) {
  const [detail, setDetail] = useState(null); const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  useEffect(() => { const controller = new AbortController(); let current = true; setLoading(true); setError(''); setDetail(null); api.pr(identifier, controller.signal, knownPR).then(value => { if (current) setDetail(value); }).catch(e => { if (current && e.name !== 'AbortError') setError(e.message); }).finally(() => { if (current) setLoading(false); }); return () => { current = false; controller.abort(); }; }, [identifier, knownPR?.id]);
  useEffect(() => { const onKey = event => { if (event.key === 'Escape') back(); }; addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey); }, [back]);
  const close = event => { if (event.target === event.currentTarget) back(); };
  const prRepo = detail?.pr?.repo || knownPR?.repo;
  const githubUrl = prRepo && detail?.pr?.number ? `https://github.com/${prRepo}/pull/${detail.pr.number}` : '';
  const showSeparateAgeChip = detail?.pr && detail.pr.state !== 'approved' && detail.pr.state !== 'merged';

  return <div className="drawer-backdrop" onMouseDown={close}><aside className="drawer" role="dialog" aria-modal="true" aria-label="Pull request details" tabIndex={-1}><button type="button" className="icon-button close" onClick={back} aria-label="Close details">×</button>
    {loading ? <><div className="eyebrow">Pull request</div><div className="skeleton" /><div className="skeleton" /></> : error || !detail ? <div className="empty"><h2>{error.includes('404') || !detail ? 'Pull request not found' : 'Could not load pull request'}</h2><p>{error || 'This pull request may have been removed.'}</p><Button onClick={back}>Back to board</Button></div> : <><div className="eyebrow">Pull request #{detail.pr.number}{prRepo ? ` · ${prRepo}` : ''}</div><h2>{detail.pr.title}</h2><div className="detail-author"><Avatar name={detail.pr.author?.login} /><span>{detail.pr.author?.login || 'Unknown author'}</span><StatusChip status={detail.pr.state === 'merged' ? 'blue' : detail.pr.state === 'approved' ? 'green' : detail.pr.state}>{LABELS[detail.pr.state] || detail.pr.state}</StatusChip>{showSeparateAgeChip && <AgeChip pr={detail.pr} />}{githubUrl && <a className="github-link" href={githubUrl} target="_blank" rel="noreferrer">View on GitHub <Icon name="external" size={12} /></a>}</div><p className="subtle">{waitingLabel(detail.pr)}</p>
      <section className="detail-section"><h3>Verdicts</h3>{detail.verdicts.length ? detail.verdicts.map(verdict => <div className="verdict-row" key={verdict.reviewer}><Avatar name={verdict.reviewer} tiny /><span>{verdict.state === 'changes_requested' ? 'Changes requested by' : verdict.state === 'dismissed' ? 'Review dismissed by' : verdict.state === 'commented' ? 'Commented by' : 'Approved by'} <b>@{verdict.reviewer}</b></span><span className="timestamp">{verdict.submittedAt ? new Date(verdict.submittedAt).toLocaleString() : ''}</span></div>) : <p className="subtle">No reviews yet</p>}</section>
      <section className="detail-section"><h3>Timeline</h3>{detail.events.length ? <ol className="timeline">{detail.events.map(event => <li key={event.id}><span className="timeline-dot">·</span><div><b>{EVENT_LABELS[event.type] || 'Pull request updated'}</b><p>{event.actor || 'GitHub'}{event.detail ? ` · ${event.detail}` : ''}</p><time>{event.occurredAt ? `${new Date(event.occurredAt).toISOString().replace('T', ' ').slice(0, 19)} UTC` : '—'}</time></div></li>)}</ol> : <p className="subtle">No timeline events yet</p>}</section></>}
  </aside></div>;
}

export default function App() {
  const [route, navigate, back] = useRoute();
  const [user, setUser] = useState(MOCK ? { id: 'mock-user', email: 'aashwin49@example.com' } : null);
  const [prs, setPrs] = useState(MOCK ? mockPRs : []);
  const [deliveries, setDeliveries] = useState(MOCK ? mockDeliveries : []);
  const [repoName, setRepoName] = useState(MOCK ? 'aashwin49/ReviewClock' : '');
  const [loading, setLoading] = useState(!MOCK);
  const [error, setError] = useState('');
  const [view, setView] = useState(() => localStorage.getItem('reviewclock-board-view') || 'all');
  const [source, setSource] = useState(null);
  const [search, setSearch] = useState('');
  const [authOpen, setAuthOpen] = useState(false);
  const [authEpoch, setAuthEpoch] = useState(0);
  const [sources, setSources] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [selectedRepo, setSelectedRepo] = useState('');
  const [liveStatus, setLiveStatus] = useState('offline');

  const userHandle = MOCK ? 'aashwin49' : user?.email ? user.email.split('@')[0] : '';
  const authenticated = MOCK || Boolean(user);
  const repoGroups = useMemo(() => groupSourcesByRepo(sources), [sources]);

  const load = useCallback(async () => {
    if (!MOCK && !hasAuthToken()) {
      setLoading(false);
      setUser(null);
      setPrs([]);
      setDeliveries([]);
      setSources([]);
      setSelectedSourceId('');
      setSelectedRepo('');
      setRepoName('');
      setLiveStatus('offline');
      setError('Authentication required. Please sign in and try again.');
      setAuthOpen(true);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [meUser, prRows] = await Promise.all([api.me(), api.prs()]);
      setUser(meUser);
      setPrs(prRows);
    } catch (e) {
      setError(e.message);
      if (e.status === 401) {
        api.clearTokens();
        setUser(null);
        setLiveStatus('offline');
        setAuthOpen(true);
      }
    }
    try { setDeliveries(await api.deliveries()); } catch { setDeliveries([]); }
    try {
      const connectedSources = await api.sources();
      setSources(connectedSources);
      setSelectedSourceId(current => connectedSources.some(item => item.id === current) ? current : '');
      setRepoName(connectedSources[0]?.repo || '');
    } catch {}
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (!MOCK) load(); }, [load]);

  // Keep the board current if a browser or proxy drops the EventSource connection.
  useEffect(() => {
    if (MOCK || !hasAuthToken()) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !hasAuthToken()) return;
      api.prs().then(setPrs).catch(() => {});
      api.deliveries().then(setDeliveries).catch(() => {});
      api.sources().then(items => setSources(current => items.map(item => ({ ...(current.find(old => old.id === item.id) || {}), ...item })))).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [authEpoch]);

  useEffect(() => {
    if (MOCK || !hasAuthToken()) {
      setLiveStatus('offline');
      return;
    }
    let active = true;
    let stream;
    let reconnectTimer;
    let retryDelay = 1000;
    setLiveStatus('reconnecting');
    const streamToken = api.currentToken();
    const cursor = createStreamCursor(sessionStorage, streamToken);
    let lastSequence = cursor.current();
    const saveCursor = sequence => { lastSequence = cursor.advance(sequence); };
    const scheduleReconnect = () => {
      if (!active || reconnectTimer || !hasAuthToken()) return;
      setLiveStatus('reconnecting');
      reconnectTimer = setTimeout(() => { reconnectTimer = null; start(); }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15000);
    };
    const start = async () => {
      if (!active || !hasAuthToken()) return;
      try {
        const { ticket } = await api.streamTicket();
        if (!active) return;
        const currentStream = new EventSource(api.streamUrl(ticket, lastSequence), { withCredentials: true });
        stream = currentStream;
        let pendingStreamWork = Promise.resolve();
        const enqueueStreamWork = task => {
          pendingStreamWork = pendingStreamWork.then(async () => {
            if (!active || stream !== currentStream) return;
            await task();
          }).catch(() => {
            if (stream === currentStream) stream = null;
            currentStream.close();
            scheduleReconnect();
          });
        };
        currentStream.onopen = () => { retryDelay = 1000; setLiveStatus('live'); };
        currentStream.onerror = () => {
          setLiveStatus('reconnecting');
          // Tickets are single-use. Do not let EventSource retry the same URL:
          // cross-site clients may not send the fallback cookie, and an expired
          // ticket cannot authenticate that retry. Reopen with a fresh ticket
          // and the last sequence this app actually processed.
          if (stream === currentStream) stream = null;
          currentStream.close();
          scheduleReconnect();
        };
        currentStream.addEventListener('resync', event => {
          enqueueStreamWork(async () => {
            const cursorSequence = Number(event.lastEventId || 0);
            const snapshot = await api.prs();
            setPrs(snapshot);
            saveCursor(cursorSequence);
          });
        });
        currentStream.addEventListener('activity', event => {
          enqueueStreamWork(async () => {
            const activity = JSON.parse(event.data);
            const sequence = Number(event.lastEventId || activity.sequence);
            if (Number.isSafeInteger(sequence) && sequence <= lastSequence) return;
            if (sequence > lastSequence + 1) setPrs(await api.prs());
            if (activity.pullRequest) setPrs(current => applyActivityToPRs(current, activity));
            saveCursor(sequence);
          });
        });
      } catch {
        scheduleReconnect();
      }
    };
    start();
    return () => { active = false; clearTimeout(reconnectTimer); stream?.close(); };
  }, [authEpoch]);

  const saveThreshold = useCallback(async (sourceIdsOrId, minutes) => {
    const ids = Array.isArray(sourceIdsOrId) ? sourceIdsOrId : [sourceIdsOrId];
    const validIds = ids.filter(Boolean);
    if (!validIds.length || !Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      return { ok: false, error: 'Threshold must be an integer from 1 to 43200.' };
    }
    try {
      const updatedList = await Promise.all(validIds.map(id => api.updateSource(id, minutes)));
      const byId = new Map(updatedList.map(item => [item.id, item]));
      setSources(current => current.map(item => byId.has(item.id) ? { ...item, ...byId.get(item.id) } : item));
      setPrs(current => recalculateStalledForSource(current, validIds, minutes));
      if (!MOCK) api.prs().then(setPrs).catch(() => {});
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, []);

  const resetSignedOutState = useCallback(() => {
    setUser(null);
    setPrs([]);
    setDeliveries([]);
    setSources([]);
    setSelectedSourceId('');
    setSelectedRepo('');
    setRepoName('');
    setLiveStatus('offline');
    setError('Authentication required. Please sign in and try again.');
    setAuthEpoch(value => value + 1);
    navigate('/dashboard');
    setAuthOpen(true);
  }, [navigate]);

  useEffect(() => api.onAuthLost(resetSignedOutState), [resetSignedOutState]);

  const signOut = useCallback(() => {
    api.logout().catch(() => {});
    resetSignedOutState();
  }, [resetSignedOutState]);

  useEffect(() => { if (route !== '/dashboard/connect') setSource(null); }, [route]);
  useEffect(() => { if (route === '/dashboard' && window.reviewClockOrigin?.isConnected) window.reviewClockOrigin.focus(); }, [route]);
  const active = route === '/dashboard/deliveries' ? 'deliveries' : route === '/dashboard/settings' ? 'settings' : route === '/dashboard/help' ? 'help' : route === '/dashboard/connect' || route.startsWith('/dashboard/prs/') ? '' : 'board';
  const children = route === '/dashboard/connect'
    ? <ConnectPage source={source} setSource={setSource} setRepoName={setRepoName} onBoardOpen={load} onUnauthorized={() => setAuthOpen(true)} authEpoch={authEpoch} navigate={navigate} />
    : route === '/dashboard/deliveries'
      ? <DeliveriesPage deliveries={deliveries} search={search} onReprocess={async () => setDeliveries(await api.deliveries())} />
      : route === '/dashboard/settings'
        ? <TeamSettingsPage view={view} setView={setView} sources={sources} selectedSourceId={selectedSourceId} onSelectSource={setSelectedSourceId} onThresholdChange={saveThreshold} onSignOut={signOut} />
        : route === '/dashboard/help'
          ? <HelpPage />
          : <Board prs={prs} loading={loading} error={error} onRetry={load} view={view} setView={value => { setView(value); localStorage.setItem('reviewclock-board-view', value); }} navigate={navigate} search={search} sources={sources} selectedRepo={selectedRepo} onSelectRepo={setSelectedRepo} onThresholdChange={saveThreshold} userHandle={userHandle} authenticated={authenticated} onOpenAuth={() => setAuthOpen(true)} />;

  const rawParam = route.match(/^\/dashboard\/prs\/([^/]+)$/)?.[1];
  const prIdentifier = rawParam ? decodeURIComponent(rawParam) : null;
  const knownPR = prIdentifier ? prs.find(pr => pr.id === prIdentifier || String(pr.number) === prIdentifier) : null;

  return <AppShell active={active} deliveries={deliveries} navigate={navigate} search={search} setSearch={setSearch} repoName={repoName} liveStatus={liveStatus} userHandle={userHandle} repoGroups={repoGroups} selectedRepo={selectedRepo} onSelectRepo={setSelectedRepo} onOpenAuth={() => setAuthOpen(true)} onSignOut={signOut}>
    {children}
    {prIdentifier && <DetailDrawer identifier={prIdentifier} knownPR={knownPR} back={back} />}
    {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} onAuthenticated={signedInUser => { setAuthOpen(false); if (signedInUser) setUser(signedInUser); setAuthEpoch(value => value + 1); load(); }} />}
  </AppShell>;
}
