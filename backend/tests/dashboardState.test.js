import { describe, expect, test } from 'vitest';
const {
  applyActivityToPRs,
  groupSourcesByRepo,
  recalculateStalledForSource,
  sourceOptionLabel,
  waitingLabel
} = await import('../../frontend/lib/dashboardState.js');

describe('React dashboard activity updates', () => {
  test('replayed activity inserts a PR without a reload and replaying it is idempotent', () => {
    const activity = {
      sequence: 17,
      sourceId: 'source-1',
      type: 'pull_request.updated',
      pullRequest: { id: 'pr-1', number: 42, title: 'Catch me up', author: 'octo', state: 'Awaiting review' }
    };

    const firstUpdate = applyActivityToPRs([], activity);
    const duplicateReplay = applyActivityToPRs(firstUpdate, activity);
    expect(firstUpdate).toHaveLength(1);
    expect(firstUpdate[0]).toMatchObject({
      id: 'pr-1', sourceId: 'source-1', number: 42,
      state: 'awaiting_review', author: { login: 'octo' }
    });
    expect(duplicateReplay).toHaveLength(1);
  });

  test('replayed close activity removes the matching PR only', () => {
    const current = [
      { id: 'pr-1', sourceId: 'source-1', number: 42 },
      { id: 'pr-2', sourceId: 'source-2', number: 42 }
    ];
    expect(applyActivityToPRs(current, {
      sourceId: 'source-1', pullRequest: { number: 42, state: 'Closed' }
    })).toEqual([current[1]]);
  });

  test('waitingLabel reflects terminal and active PR states accurately', () => {
    expect(waitingLabel({ state: 'merged' })).toBe('Merged');
    expect(waitingLabel({ state: 'approved' })).toBe('Ready to merge');
    expect(waitingLabel({ state: 'changes_requested' })).toBe('Waiting on author');
    expect(waitingLabel({ state: 'draft' })).toBe('Draft');
    expect(waitingLabel({ state: 'awaiting_review', waitingOn: 'octo' })).toBe('Waiting on @octo');
    expect(waitingLabel({ state: 'awaiting_review' })).toBe('Waiting on reviewer');
  });

  test('recalculateStalledForSource clears and flags stalled PRs for matching sources', () => {
    const nowMs = new Date('2026-11-29T12:00:00.000Z').getTime();
    const prs = [
      { id: '1', sourceId: 's1', state: 'awaiting_review', waitingSince: '2026-11-29T10:00:00.000Z', stalled: true },
      { id: '2', sourceId: 's2', state: 'awaiting_review', waitingSince: '2026-11-29T10:00:00.000Z', stalled: true },
      { id: '3', sourceId: 's1', state: 'merged', waitingSince: '2026-11-29T01:00:00.000Z', stalled: false }
    ];
    const raised = recalculateStalledForSource(prs, 's1', 180, nowMs);
    expect(raised.map(pr => pr.stalled)).toEqual([false, true, false]);

    const lowered = recalculateStalledForSource(raised, 's1', 60, nowMs);
    expect(lowered.map(pr => pr.stalled)).toEqual([true, true, false]);
  });

  test('groupSourcesByRepo deduplicates case-insensitively and sourceOptionLabel disambiguates duplicates', () => {
    const sources = [
      { id: 'abc1111', repo: 'aashwin49/Reviewclock', status: 'waiting' },
      { id: 'abc2222', repo: 'aashwin49/ReviewClock', status: 'connected' },
      { id: 'def3333', repo: 'aashwin49/other', status: 'connected' }
    ];
    const groups = groupSourcesByRepo(sources);
    expect(groups).toHaveLength(2);
    expect(groups[0].primarySource.id).toBe('abc2222');
    expect(groups[0].sourceIds).toEqual(['abc1111', 'abc2222']);
    expect(sourceOptionLabel(sources[0], sources)).toBe('aashwin49/Reviewclock (waiting · 1111)');
    expect(sourceOptionLabel(sources[2], sources)).toBe('aashwin49/other');
  });
});
