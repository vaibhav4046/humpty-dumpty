import { describe, expect, it } from 'vitest';
import { SentenceSplitter, cleanForSpeech, splitSentences } from './sentence';
import { ProgressAggregator } from './progress';

describe('SentenceSplitter', () => {
  it('splits plain text into sentences', () => {
    expect(splitSentences('Hello there. How are you? Great!')).toEqual(['Hello there.', 'How are you?', 'Great!']);
  });
  it('releases the first sentence as soon as it is complete while streaming', () => {
    const s = new SentenceSplitter();
    expect(s.push('Sure, I can he')).toEqual([]);
    expect(s.push('lp with that.')).toEqual([]); // no whitespace yet: could be "that.5"
    expect(s.push(' Next, ')).toEqual(['Sure, I can help with that.']);
    expect(s.flush()).toEqual(['Next,']);
  });
  it('gives the same result char by char as in bulk', () => {
    const text = 'Dr. Smith met Mr. Jones at 3.5 percent. Is that right? Yes!\nNew line item here';
    const s = new SentenceSplitter();
    const streamed = [...text].flatMap((c) => s.push(c)).concat(s.flush());
    expect(streamed).toEqual(splitSentences(text));
    expect(streamed[0]).toBe('Dr. Smith met Mr. Jones at 3.5 percent.');
  });
  it('does not split on initials or e.g.', () => {
    expect(splitSentences('Ask J. Smith about it, e.g. tomorrow. Ok.')).toEqual([
      'Ask J. Smith about it, e.g. tomorrow.',
      'Ok.',
    ]);
  });
  it('keeps list numbers attached to their item', () => {
    expect(splitSentences('1. First thing\n2. Second thing')).toEqual(['1. First thing', '2. Second thing']);
  });
  it('breaks overlong sentences at a comma', () => {
    const long = `${'word '.repeat(30)}end, ${'more '.repeat(40)}done`;
    const parts = splitSentences(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 245)).toBe(true);
  });
  it('flush on empty returns nothing', () => {
    expect(new SentenceSplitter().flush()).toEqual([]);
  });
});

describe('SentenceSplitter eagerFirst', () => {
  const text = 'Thanks for telling me about your last role at the logistics firm, and what you would like to do next. Then more.';
  it('releases the first chunk at a clause break so audio can start sooner', () => {
    const s = new SentenceSplitter(true);
    expect(s.push(text.slice(0, 60))).toEqual([]); // no clause break yet
    expect(s.push(text.slice(60, 75))).toEqual(['Thanks for telling me about your last role at the logistics firm,']);
    expect(s.push(text.slice(75))).toEqual(['and what you would like to do next.']);
  });
  it('does nothing special for short first clauses or after the first chunk', () => {
    const s = new SentenceSplitter(true);
    expect(s.push('Sure, I can help with that, but first tell me more. ')).toEqual(['Sure, I can help with that, but first tell me more.']);
    expect(s.push('One more thing, okay, and a long second clause that goes on and on for quite a while, yes ')).toEqual([]);
  });
  it('is off by default', () => {
    expect(new SentenceSplitter().push(text.slice(0, 80))).toEqual([]);
  });
});

describe('cleanForSpeech', () => {
  it('removes markdown, links, code and emoji', () => {
    expect(cleanForSpeech('**Bold** and [a link](http://x.y) `code` \u{1F600}')).toBe('Bold and a link code');
    expect(cleanForSpeech('- bullet item')).toBe('bullet item');
    expect(cleanForSpeech('```js\nx\n```')).toBe('');
  });
  it('returns empty when nothing speakable remains', () => {
    expect(cleanForSpeech('***')).toBe('');
  });
});

describe('ProgressAggregator', () => {
  it('aggregates files, never goes backwards, ends at 100', () => {
    const seen: number[] = [];
    const p = new ProgressAggregator((v) => seen.push(v));
    p.update({ status: 'progress', file: 'a', loaded: 50, total: 100 });
    p.update({ status: 'progress', file: 'b', loaded: 0, total: 100 });
    p.update({ status: 'progress', file: 'a', loaded: 100, total: 100 });
    p.update({ status: 'done', file: 'b' });
    p.update({ status: 'initiate', file: 'c' });
    p.finish();
    expect(seen).toEqual([50, 99, 100]);
  });
});
