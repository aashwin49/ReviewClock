const PR_STATES = {
  Draft: 'draft',
  'Awaiting review': 'awaiting_review',
  'Changes requested': 'changes_requested',
  Approved: 'approved',
  Merged: 'merged'
};

export function applyActivityToPRs(current, activity) {
  if (!activity?.pullRequest) return current;
  const pr = activity.pullRequest;
  if (pr.state === 'Closed') {
    return current.filter(item => !(item.sourceId === activity.sourceId && item.number === pr.number));
  }

  const incoming = {
    ...pr,
    state: PR_STATES[pr.state] || pr.state,
    author: typeof pr.author === 'string' ? { login: pr.author } : pr.author,
    sourceId: activity.sourceId
  };
  const mapped = incoming.id ? incoming : { ...incoming, id: `${incoming.sourceId}:${incoming.number}` };
  const index = current.findIndex(item => item.id === mapped.id ||
    (item.number === mapped.number && item.sourceId === mapped.sourceId));
  if (index < 0) return [mapped, ...current];

  const next = [...current];
  next[index] = { ...next[index], ...mapped };
  return next;
}

export function waitingLabel(pr) {
  if (!pr) return '';
  if (pr.state === 'merged') return 'Merged';
  if (pr.state === 'approved') return 'Ready to merge';
  if (pr.state === 'changes_requested') return 'Waiting on author';
  if (pr.state === 'draft') return 'Draft';
  return pr.waitingOn ? `Waiting on @${pr.waitingOn}` : 'Waiting on reviewer';
}

export function recalculateStalledForSource(prs, sourceIds, thresholdMinutes, nowMs = Date.now()) {
  const idSet = new Set(Array.isArray(sourceIds) ? sourceIds : [sourceIds]);
  const thresholdMs = thresholdMinutes * 60_000;
  return prs.map(pr => {
    if (!idSet.has(pr.sourceId)) return pr;
    if (pr.state !== 'awaiting_review' || !pr.waitingSince) {
      return pr.stalled ? { ...pr, stalled: false } : pr;
    }
    const elapsedMs = nowMs - new Date(pr.waitingSince).getTime();
    const stalled = Number.isFinite(elapsedMs) && elapsedMs >= thresholdMs;
    return pr.stalled === stalled ? pr : { ...pr, stalled };
  });
}

export function groupSourcesByRepo(sources) {
  const groups = new Map();
  for (const source of sources || []) {
    const repo = String(source.repo || '').trim();
    if (!repo) continue;
    const key = repo.toLowerCase();
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        repo,
        primarySource: source,
        sourceIds: [source.id]
      });
    } else {
      existing.sourceIds.push(source.id);
      if (existing.primarySource.status !== 'connected' && source.status === 'connected') {
        existing.primarySource = source;
        existing.repo = repo;
      }
    }
  }
  return [...groups.values()];
}

export function sourceOptionLabel(source, sources) {
  const key = String(source.repo || '').toLowerCase();
  const count = (sources || []).filter(item => String(item.repo || '').toLowerCase() === key).length;
  if (count <= 1) return source.repo;
  const suffix = String(source.id || '').slice(-4);
  return `${source.repo} (${source.status}${suffix ? ` · ${suffix}` : ''})`;
}
