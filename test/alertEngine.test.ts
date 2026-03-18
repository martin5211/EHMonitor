import { AlertEngine } from '../src/alertEngine';
import { CacheMetrics, CacheSnapshot } from '../src/monitorController';

function makeMetrics(overrides: Partial<CacheMetrics> = {}): CacheMetrics {
  return {
    cacheName: 'testCache',
    timestamp: Date.now(),
    hitCount: 100,
    missCount: 20,
    hitRatio: 100 / 120,
    putCount: 0,
    removalCount: 0,
    evictionCount: 0,
    expirationCount: 0,
    size: 50,
    heapBytes: 0,
    offHeapBytes: 0,
    diskBytes: 0,
    averageGetTime: 0,
    ...overrides
  };
}

function makeSnapshot(caches: CacheMetrics[]): CacheSnapshot {
  return { caches, collectedAt: Date.now(), mode: 'jmx' };
}

describe('AlertEngine', () => {
  let engine: AlertEngine;

  beforeEach(() => {
    engine = new AlertEngine();
  });

  describe('lowHitRatio', () => {
    it('should alert when hit ratio is below threshold', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      expect(newAlerts).toHaveLength(1);
      expect(newAlerts[0].type).toBe('lowHitRatio');
      expect(newAlerts[0].cacheName).toBe('testCache');
    });

    it('should not alert when hit ratio is above threshold', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.8, hitCount: 80, missCount: 20 })]));
      expect(newAlerts).toHaveLength(0);
    });

    it('should not alert when there is no activity', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0, hitCount: 0, missCount: 0 })]));
      expect(newAlerts).toHaveLength(0);
    });

    it('should respect custom threshold', () => {
      engine.updateThresholds({ hitRatioMin: 0.9 });
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.85, hitCount: 85, missCount: 15 })]));
      expect(newAlerts).toHaveLength(1);
      expect(newAlerts[0].type).toBe('lowHitRatio');
    });
  });

  describe('evictionSpike', () => {
    it('should alert when evictions spike', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ evictionCount: 10 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ evictionCount: 20 })]));
      expect(newAlerts).toHaveLength(1);
      expect(newAlerts[0].type).toBe('evictionSpike');
    });

    it('should not alert on first poll', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ evictionCount: 100 })]));
      expect(newAlerts.filter(a => a.type === 'evictionSpike')).toHaveLength(0);
    });

    it('should not alert when previous evictions were 0', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ evictionCount: 0 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ evictionCount: 5 })]));
      expect(newAlerts.filter(a => a.type === 'evictionSpike')).toHaveLength(0);
    });
  });

  describe('cacheEmpty', () => {
    it('should alert when cache becomes empty', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ size: 50 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ size: 0 })]));
      expect(newAlerts.some(a => a.type === 'cacheEmpty')).toBe(true);
    });

    it('should not alert when cache was already empty', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ size: 0 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ size: 0 })]));
      expect(newAlerts.some(a => a.type === 'cacheEmpty')).toBe(false);
    });
  });

  describe('highMissRate', () => {
    it('should alert after consecutive polls with zero new hits', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 10, missCount: 5 })]));
      let result;
      for (let i = 1; i <= 3; i++) {
        result = engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 10, missCount: 5 + i })]));
      }
      expect(result!.newAlerts.some(a => a.type === 'highMissRate')).toBe(true);
    });

    it('should reset counter when hits increase', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 10, missCount: 5 })]));
      engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 10, missCount: 6 })]));
      engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 10, missCount: 7 })]));
      engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 11, missCount: 8 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitCount: 11, missCount: 9 })]));
      expect(newAlerts.some(a => a.type === 'highMissRate')).toBe(false);
    });
  });

  describe('latencySpike', () => {
    it('should alert when latency exceeds threshold', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ averageGetTime: 150 })]));
      expect(newAlerts.some(a => a.type === 'latencySpike')).toBe(true);
    });

    it('should not alert when latency is 0', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ averageGetTime: 0 })]));
      expect(newAlerts.some(a => a.type === 'latencySpike')).toBe(false);
    });

    it('should not alert when latency is below threshold', () => {
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ averageGetTime: 50 })]));
      expect(newAlerts.some(a => a.type === 'latencySpike')).toBe(false);
    });
  });

  describe('deduplication', () => {
    it('should not emit new alert twice but keep it active', () => {
      const snapshot = makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]);
      const first = engine.evaluate(snapshot);
      const second = engine.evaluate(snapshot);
      expect(first.newAlerts).toHaveLength(1);
      expect(second.newAlerts).toHaveLength(0);
      // But it should still be in activeAlerts
      expect(second.activeAlerts).toHaveLength(1);
    });

    it('should re-emit after condition clears and returns', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.8, hitCount: 80, missCount: 20 })]));
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      expect(newAlerts).toHaveLength(1);
      expect(newAlerts[0].type).toBe('lowHitRatio');
    });
  });

  describe('activeAlerts', () => {
    it('should return empty activeAlerts when conditions clear', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      const { activeAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.8, hitCount: 80, missCount: 20 })]));
      expect(activeAlerts).toHaveLength(0);
    });

    it('should persist activeAlerts across polls while condition holds', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      const { activeAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      expect(activeAlerts).toHaveLength(1);
      expect(activeAlerts[0].type).toBe('lowHitRatio');
    });
  });

  describe('clearAlerts', () => {
    it('should reset all state', () => {
      engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      engine.clearAlerts();
      const { newAlerts } = engine.evaluate(makeSnapshot([makeMetrics({ hitRatio: 0.3, hitCount: 30, missCount: 70 })]));
      expect(newAlerts).toHaveLength(1);
    });
  });
});
