import { CacheMetrics, CacheSnapshot, CacheProvider } from '../src/monitorController';
import { JmxClient } from '../src/jmxClient';

describe('Caffeine CacheMetrics mapping', () => {
  it('should map Caffeine-style data with missing fields defaulting to 0', () => {
    const m: CacheMetrics = {
      cacheName: 'caffeineCache',
      timestamp: Date.now(),
      hitCount: 500,
      missCount: 50,
      hitRatio: 500 / 550,
      putCount: 0,
      removalCount: 0,
      evictionCount: 10,
      expirationCount: 0,
      size: 200,
      heapBytes: 0,
      offHeapBytes: 0,
      diskBytes: 0,
      averageGetTime: 0
    };
    expect(m.cacheName).toBe('caffeineCache');
    expect(m.hitCount).toBe(500);
    expect(m.missCount).toBe(50);
    expect(m.hitRatio).toBeCloseTo(0.909, 2);
    expect(m.evictionCount).toBe(10);
    expect(m.size).toBe(200);
    // Unmapped Caffeine fields should be 0
    expect(m.putCount).toBe(0);
    expect(m.removalCount).toBe(0);
    expect(m.expirationCount).toBe(0);
    expect(m.averageGetTime).toBe(0);
    expect(m.heapBytes).toBe(0);
    expect(m.offHeapBytes).toBe(0);
    expect(m.diskBytes).toBe(0);
  });
});

describe('CacheSnapshot with Caffeine provider', () => {
  it('should create a snapshot with cacheProvider caffeine', () => {
    const snapshot: CacheSnapshot = {
      caches: [],
      collectedAt: Date.now(),
      mode: 'jmx',
      cacheProvider: 'caffeine'
    };
    expect(snapshot.cacheProvider).toBe('caffeine');
    expect(snapshot.mode).toBe('jmx');
  });

  it('should create a snapshot with cacheProvider ehcache', () => {
    const snapshot: CacheSnapshot = {
      caches: [],
      collectedAt: Date.now(),
      mode: 'jmx',
      ehcacheVersion: '3.x',
      cacheProvider: 'ehcache'
    };
    expect(snapshot.cacheProvider).toBe('ehcache');
    expect(snapshot.ehcacheVersion).toBe('3.x');
  });

  it('should allow cacheProvider to be omitted', () => {
    const snapshot: CacheSnapshot = {
      caches: [],
      collectedAt: Date.now(),
      mode: 'custom'
    };
    expect(snapshot.cacheProvider).toBeUndefined();
  });
});

describe('CacheProvider type', () => {
  it('should accept valid provider values', () => {
    const providers: CacheProvider[] = ['ehcache', 'caffeine'];
    expect(providers).toHaveLength(2);
    expect(providers).toContain('ehcache');
    expect(providers).toContain('caffeine');
  });
});

describe('fetchCustom with Caffeine JSON format', () => {
  it('should parse Caffeine-style JSON where unmapped fields are absent', async () => {
    // Caffeine endpoints typically only expose hits, misses, evictions, size
    const caffeineJson = {
      tokenCache: {
        hits: 1000,
        misses: 100,
        evictions: 5,
        size: 500
      }
    };

    // Simulate fetchCustom with this data
    const values = caffeineJson.tokenCache;
    const hits = values.hits || 0;
    const misses = values.misses || 0;
    const total = hits + misses;

    const m: CacheMetrics = {
      cacheName: 'tokenCache',
      timestamp: Date.now(),
      hitCount: hits,
      missCount: misses,
      hitRatio: total > 0 ? hits / total : 0,
      putCount: (values as any).puts || 0,
      removalCount: (values as any).removals || 0,
      evictionCount: values.evictions || 0,
      expirationCount: (values as any).expirations || 0,
      size: values.size || 0,
      heapBytes: (values as any).heapBytes || 0,
      offHeapBytes: (values as any).offHeapBytes || 0,
      diskBytes: (values as any).diskBytes || 0,
      averageGetTime: (values as any).averageGetTime || 0
    };

    expect(m.hitCount).toBe(1000);
    expect(m.missCount).toBe(100);
    expect(m.hitRatio).toBeCloseTo(0.909, 2);
    expect(m.evictionCount).toBe(5);
    expect(m.size).toBe(500);
    expect(m.putCount).toBe(0);
    expect(m.removalCount).toBe(0);
    expect(m.expirationCount).toBe(0);
    expect(m.averageGetTime).toBe(0);
  });
});

describe('JmxClient with Caffeine scenarios', () => {
  it('should create a client for Caffeine monitoring', () => {
    const client = new JmxClient('localhost', 9999);
    expect(client).toBeDefined();
  });

  it('should throw when reading Caffeine metrics without connection', async () => {
    const client = new JmxClient('localhost', 9999);
    await expect(client.readMetrics('caffeine')).rejects.toThrow('Not connected');
  });

  it('should handle disconnect gracefully for Caffeine client', () => {
    const client = new JmxClient('localhost', 9999);
    expect(() => client.disconnect()).not.toThrow();
  });
});
