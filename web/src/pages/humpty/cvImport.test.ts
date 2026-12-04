import { describe, expect, it } from 'vitest';
import { skillsToRemove, splitSkills } from './CvImport';

describe('CV review step', () => {
  it('splits the skills row', () => {
    expect(splitSkills('TypeScript, React ,  Playwright')).toEqual(['TypeScript', 'React', 'Playwright']);
    expect(splitSkills('')).toEqual([]);
  });
  it('removes only dropped skills the profile did not already have', () => {
    expect(skillsToRemove(['TypeScript', 'React', 'CSS'], ['TypeScript'], ['react'])).toEqual(['CSS']);
    expect(skillsToRemove(['A', 'B'], ['A', 'B'], [])).toEqual([]);
  });
});
