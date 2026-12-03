import { describe, expect, it } from 'vitest';
import type { FeedItem } from '../../api';
import { formatRange, groupByBucket, idAfterRemoval, isTypingTarget, safeHttpUrl, stepId } from './exploreUtils';

const it_ = (id: string, bucket: FeedItem['bucket']): FeedItem => ({ job: { id } as FeedItem['job'], bucket } as FeedItem);

describe('exploreUtils', () => {
  it('groups by day bucket in fixed order and drops empty groups', () => {
    const g = groupByBucket([it_('a', 'Earlier'), it_('b', 'Today'), it_('c', 'Today')]);
    expect(g.map((x) => x.bucket)).toEqual(['Today', 'Earlier']);
    expect(g[0].items.map((i) => i.job.id)).toEqual(['b', 'c']);
  });

  it('stepId moves, clamps and starts sensibly', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepId(ids, null, 1)).toBe('a');
    expect(stepId(ids, null, -1)).toBe('c');
    expect(stepId(ids, 'a', 1)).toBe('b');
    expect(stepId(ids, 'c', 1)).toBe('c');
    expect(stepId(ids, 'a', -1)).toBe('a');
    expect(stepId([], 'a', 1)).toBeNull();
  });

  it('idAfterRemoval picks the neighbour', () => {
    expect(idAfterRemoval(['a', 'b', 'c'], 'b')).toBe('c');
    expect(idAfterRemoval(['a', 'b', 'c'], 'c')).toBe('b');
    expect(idAfterRemoval(['a'], 'a')).toBeNull();
  });

  it('ignores shortcuts while typing', () => {
    expect(isTypingTarget(document.createElement('input'))).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('only http(s) links are clickable', () => {
    expect(safeHttpUrl('https://x.test/a')).toBe('https://x.test/a');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
  });

  it('formats pay ranges', () => {
    expect(formatRange(60000, 85000, 'GBP')).toBe('£60k–£85k');
    expect(formatRange(900, 1200, 'XYZ')).toBe('XYZ 900–XYZ 1k');
  });
});
