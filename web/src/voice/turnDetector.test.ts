import { describe, expect, it } from 'vitest';
import { TurnDetector, DEFAULT_TURN_CONFIG, type TurnInput } from './turnDetector';
import { analyzeText, cleanTranscript, isYesNoAnswer, looksLikeYesNoQuestion } from './linguistics';

const td = new TurnDetector();
const at = (text: string, silenceMs: number, extra: Partial<TurnInput> = {}) =>
  td.update({ text, silenceMs, speaking: false, ...extra });
const waitFor = (text: string, extra: Partial<TurnInput> = {}) => at(text, 0, extra).waitMs;

describe('TurnDetector: complete text ends quickly', () => {
  it('ends a punctuated statement at the base wait', () => {
    const d = at('I work as a backend engineer.', 600);
    expect(d.endOfTurn).toBe(true);
    expect(d.waitMs).toBe(600);
    expect(d.confidence).toBeGreaterThan(0.8);
  });
  it('does not end before the base wait', () => {
    expect(at('I work as a backend engineer.', 599).endOfTurn).toBe(false);
  });
  it('treats a question mark as complete with a slightly shorter wait', () => {
    const d = at('What does the role involve?', 510);
    expect(d.endOfTurn).toBe(true);
    expect(d.waitMs).toBe(510);
  });
  it('recognises unpunctuated question form (browser STT has no punctuation)', () => {
    const d = at('what does the role involve', 0);
    expect(d.reason).toBe('question-form');
    expect(d.waitMs).toBeLessThan(waitFor('i work as a backend engineer in london'));
  });
  it('uses a medium wait for unpunctuated statements', () => {
    expect(waitFor('i work as a backend engineer in london')).toBe(840);
  });
});

describe('TurnDetector: unfinished text waits longer', () => {
  it.each(['I have experience with Python and', 'I like the product but', 'We shipped it because', 'It was great, so'])(
    'extends the wait after a trailing conjunction: %s',
    (t) => {
      const w = waitFor(t);
      expect(w).toBeGreaterThan(1700);
      expect(w).toBeLessThanOrEqual(2200);
    },
  );
  it('waits the longest after a trailing filler', () => {
    const d = at('I was working on, um', 1000);
    expect(d.waitMs).toBeGreaterThanOrEqual(2200);
    expect(d.endOfTurn).toBe(false);
    expect(d.reason).toContain('trailing-filler');
  });
  it('recognises unfinished phrases like "my name is" and "I want to"', () => {
    expect(waitFor('hi my name is')).toBeGreaterThan(1900);
    expect(waitFor('I want to')).toBeGreaterThan(1900);
    expect(waitFor("I'd like to")).toBeGreaterThan(1900);
  });
  it('waits after trailing commas and ellipses', () => {
    expect(waitFor('Well, I started in finance,')).toBeGreaterThan(1300);
    expect(waitFor('So I was thinking...')).toBeGreaterThan(1500);
  });
  it('waits on unbalanced brackets or quotes', () => {
    expect(waitFor('the project (which was internal')).toBeGreaterThan(1700);
    expect(waitFor('he said "we should go')).toBeGreaterThan(1700);
  });
  it('waits on number dictation that has just started', () => {
    expect(waitFor('my number is oh seven seven double oh')).toBeGreaterThan(1000);
  });
  it('waits on a lone unknown word', () => {
    expect(waitFor('banana')).toBeGreaterThan(waitFor('okay'));
  });
  it('downgrades punctuation that follows a function word', () => {
    expect(waitFor('I went to the.')).toBeGreaterThan(waitFor('I went home.'));
  });
  it('is lenient about a question that legitimately ends in a preposition', () => {
    expect(waitFor('what are you looking for')).toBeLessThan(waitFor('I am here because of'));
  });
  it('ends an unfinished turn after the extended wait', () => {
    expect(at('I have experience with Python and', 2200).endOfTurn).toBe(true);
  });
});

describe('TurnDetector: yes/no cues', () => {
  it('shrinks the wait for a short answer to a yes/no question', () => {
    const d = at('Yes', 300, { expect: 'yesno' });
    expect(d.endOfTurn).toBe(true);
    expect(d.waitMs).toBe(300);
    expect(d.reason).toBe('yes-no-answer');
  });
  it('does not shrink for a long answer even with a yes/no cue', () => {
    expect(waitFor('Yes I have been there for about six years now', { expect: 'yesno' })).toBeGreaterThan(300);
  });
  it('a bare yes without a cue is quick but not instant', () => {
    expect(waitFor('No thanks')).toBe(450);
  });
  it('keeps waiting on "yes and" even with a cue', () => {
    expect(waitFor('yes and', { expect: 'yesno' })).toBeGreaterThan(1500);
  });
});

describe('TurnDetector: speaking, empty text and hard max', () => {
  it('never ends while the user is speaking', () => {
    const d = td.update({ text: 'Done.', silenceMs: 9000, speaking: true });
    expect(d.endOfTurn).toBe(false);
    expect(d.reason).toBe('speaking');
  });
  it('waits, then gives up on an empty transcript', () => {
    expect(at('', 1000).endOfTurn).toBe(false);
    const d = at('   ', 1500);
    expect(d.endOfTurn).toBe(true);
    expect(d.reason).toBe('no-text-give-up');
    expect(d.confidence).toBe(0);
  });
  it('never waits past the hard max, even for slow hesitant speakers', () => {
    const d = at('um um um I want to', 4000, {
      speechMs: 12000,
      midTurnPausesMs: [900, 1200, 1500, 2000, 2500],
    });
    expect(d.waitMs).toBeLessThanOrEqual(DEFAULT_TURN_CONFIG.hardMaxMs);
    expect(d.endOfTurn).toBe(true);
  });
  it('clamps negative silence to zero', () => {
    expect(at('Hi.', -50).endOfTurn).toBe(false);
  });
});

describe('TurnDetector: speech-rate and hesitation adjustment', () => {
  const text = 'I have worked on payment systems for years and I really enjoyed it';
  it('gives slow speakers more time', () => {
    expect(waitFor(text, { speechMs: 11000 })).toBeGreaterThan(waitFor(text, { speechMs: 4000 }));
  });
  it('shortens the wait slightly for fast speakers', () => {
    expect(waitFor(text, { speechMs: 2800 })).toBeLessThan(waitFor(text));
  });
  it('gives more time after long mid-turn pauses', () => {
    expect(waitFor(text, { midTurnPausesMs: [1200, 900] })).toBeGreaterThan(waitFor(text, { midTurnPausesMs: [200] }));
  });
  it('counts spoken fillers as hesitation', () => {
    expect(waitFor('um so I uh worked there for six years')).toBeGreaterThan(waitFor('so I worked there for six years'));
  });
  it('ignores rate when there is too little evidence', () => {
    expect(waitFor('hello there friend', { speechMs: 600 })).toBe(waitFor('hello there friend'));
  });
});

describe('TurnDetector: config', () => {
  it('honours a custom base wait', () => {
    expect(new TurnDetector({ baseMs: 400 }).update({ text: 'Done.', silenceMs: 400, speaking: false }).endOfTurn).toBe(true);
  });
  it('rejects inconsistent configs', () => {
    expect(() => new TurnDetector({ baseMs: 3000, extendedMs: 2000 })).toThrow(RangeError);
    expect(() => new TurnDetector({ hardMaxMs: 1000 })).toThrow(RangeError);
    expect(() => new TurnDetector({ minWaitMs: 0 })).toThrow(RangeError);
  });
});

describe('linguistics helpers', () => {
  it('classifies kinds', () => {
    expect(analyzeText('').kind).toBe('empty');
    expect(analyzeText('That sounds good.').kind).toBe('complete');
    expect(analyzeText('That sounds good and').kind).toBe('incomplete');
  });
  it('detects yes/no answers', () => {
    expect(isYesNoAnswer('Yeah, sure.')).toBe(true);
    expect(isYesNoAnswer('I am not sure what you mean by that at all')).toBe(false);
  });
  it('detects yes/no questions from the agent', () => {
    expect(looksLikeYesNoQuestion('Great. Are you open to relocating?')).toBe(true);
    expect(looksLikeYesNoQuestion('Where do you want to work?')).toBe(false);
    expect(looksLikeYesNoQuestion('Would you prefer London or Berlin?')).toBe(false);
    expect(looksLikeYesNoQuestion('Tell me more.')).toBe(false);
  });
  it('strips whisper non-speech tags', () => {
    expect(cleanTranscript(' [BLANK_AUDIO] ')).toBe('');
    expect(cleanTranscript('Hello (laughs) there *music*')).toBe('Hello there');
  });
});
