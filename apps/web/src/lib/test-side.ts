// Which of SRI's sides the documents go to, as the shell names it: the test copy, or a whole
// deployment that isn't production (FR-ONB-6). null on the real company in production.
export type TestSide = 'test' | 'local' | 'staging';

export function testSide(mode: 'TEST' | 'PRODUCTION', appEnv: string): TestSide | null {
  if (mode === 'TEST') return 'test';
  if (appEnv === 'local' || appEnv === 'staging') return appEnv;
  return null;
}
