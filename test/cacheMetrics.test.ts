import { CacheMetrics, CacheSnapshot } from '../src/monitorController';

describe('CacheMetrics interface', () => {
  it('should create a valid CacheMetrics object', () => {
    const m: CacheMetrics = {
      cacheName: 'testCache',
      timestamp: Date.now(),
      hitCount: 100,
      missCount: 10,
      hitRatio: 0.909,
      putCount: 50,
      removalCount: 5,
      evictionCount: 2,
      expirationCount: 3,
      size: 43,
      heapBytes: 1024,
      offHeapBytes: 0,
      diskBytes: 0,
      averageGetTime: 0.5
    };
    expect(m.cacheName).toBe('testCache');
    expect(m.hitRatio).toBeCloseTo(0.909);
  });

  it('should create a valid CacheSnapshot', () => {
    const snapshot: CacheSnapshot = {
      caches: [],
      collectedAt: Date.now(),
      mode: 'jmx',
      ehcacheVersion: '3.x'
    };
    expect(snapshot.mode).toBe('jmx');
    expect(snapshot.ehcacheVersion).toBe('3.x');
  });

  it('should support all three modes', () => {
    const modes: Array<CacheSnapshot['mode']> = ['jmx', 'custom', 'mapped'];
    for (const mode of modes) {
      const s: CacheSnapshot = { caches: [], collectedAt: 0, mode };
      expect(s.mode).toBe(mode);
    }
  });
});
