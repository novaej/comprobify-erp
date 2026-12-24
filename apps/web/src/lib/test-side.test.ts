import { describe, expect, it } from 'vitest';
import { testSide } from './test-side';

// FR-ONB-6: the stripe and tab mark every screen whose documents go to SRI's test side.
describe('testSide', () => {
  it('marks the test copy on every deployment', () => {
    expect(testSide('TEST', 'production')).toBe('test');
    expect(testSide('TEST', 'local')).toBe('test');
  });

  it('marks the real company on a deployment that is not production', () => {
    expect(testSide('PRODUCTION', 'local')).toBe('local');
    expect(testSide('PRODUCTION', 'staging')).toBe('staging');
  });

  it('leaves the real company in production unmarked', () => {
    expect(testSide('PRODUCTION', 'production')).toBeNull();
  });
});
