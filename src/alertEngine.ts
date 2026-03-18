import { CacheMetrics, CacheSnapshot } from './monitorController';

export type AlertType = 'lowHitRatio' | 'evictionSpike' | 'cacheEmpty' | 'highMissRate' | 'latencySpike';

export interface Alert {
  type: AlertType;
  cacheName: string;
  message: string;
  value: number;
  threshold: number;
  timestamp: number;
}

export interface AlertThresholds {
  hitRatioMin: number;
  evictionSpikePercent: number;
  latencyMaxMs: number;
  consecutiveMissPolls: number;
}

const DEFAULT_THRESHOLDS: AlertThresholds = {
  hitRatioMin: 0.5,
  evictionSpikePercent: 50,
  latencyMaxMs: 100,
  consecutiveMissPolls: 3,
};

export class AlertEngine {
  private thresholds: AlertThresholds = { ...DEFAULT_THRESHOLDS };
  private previousMetrics = new Map<string, CacheMetrics>();
  private consecutiveZeroHits = new Map<string, number>();
  private activeAlertKeys = new Set<string>();

  updateThresholds(t: Partial<AlertThresholds>): void {
    this.thresholds = { ...this.thresholds, ...t };
  }

  evaluate(snapshot: CacheSnapshot): { newAlerts: Alert[]; activeAlerts: Alert[] } {
    const newAlerts: Alert[] = [];
    const activeAlerts: Alert[] = [];
    const currentKeys = new Set<string>();

    const addAlert = (alert: Alert) => {
      const key = `${alert.type}:${alert.cacheName}`;
      currentKeys.add(key);
      activeAlerts.push(alert);
      if (!this.activeAlertKeys.has(key)) {
        newAlerts.push(alert);
      }
    };

    for (const cache of snapshot.caches) {
      const prev = this.previousMetrics.get(cache.cacheName);

      // 1. Low hit ratio
      const totalGets = cache.hitCount + cache.missCount;
      if (totalGets > 0 && cache.hitRatio < this.thresholds.hitRatioMin) {
        addAlert({
          type: 'lowHitRatio',
          cacheName: cache.cacheName,
          message: `${cache.cacheName}: hit ratio ${(cache.hitRatio * 100).toFixed(1)}% is below ${(this.thresholds.hitRatioMin * 100).toFixed(0)}% threshold`,
          value: cache.hitRatio,
          threshold: this.thresholds.hitRatioMin,
          timestamp: cache.timestamp,
        });
      }

      // 2. Eviction spike
      if (prev && prev.evictionCount > 0) {
        const delta = cache.evictionCount - prev.evictionCount;
        const pctIncrease = (delta / prev.evictionCount) * 100;
        if (delta > 0 && pctIncrease > this.thresholds.evictionSpikePercent) {
          addAlert({
            type: 'evictionSpike',
            cacheName: cache.cacheName,
            message: `${cache.cacheName}: evictions spiked by ${pctIncrease.toFixed(0)}% (${prev.evictionCount} -> ${cache.evictionCount})`,
            value: pctIncrease,
            threshold: this.thresholds.evictionSpikePercent,
            timestamp: cache.timestamp,
          });
        }
      }

      // 3. Cache empty
      if (prev && prev.size > 0 && cache.size === 0) {
        addAlert({
          type: 'cacheEmpty',
          cacheName: cache.cacheName,
          message: `${cache.cacheName}: cache is now empty (was ${prev.size} items)`,
          value: 0,
          threshold: 0,
          timestamp: cache.timestamp,
        });
      }

      // 4. High miss rate (consecutive polls with zero new hits)
      if (prev) {
        const hitsUnchanged = cache.hitCount === prev.hitCount;
        const hasActivity = cache.missCount > prev.missCount;
        if (hitsUnchanged && hasActivity) {
          const count = (this.consecutiveZeroHits.get(cache.cacheName) || 0) + 1;
          this.consecutiveZeroHits.set(cache.cacheName, count);
          if (count >= this.thresholds.consecutiveMissPolls) {
            addAlert({
              type: 'highMissRate',
              cacheName: cache.cacheName,
              message: `${cache.cacheName}: no new hits for ${count} consecutive polls`,
              value: count,
              threshold: this.thresholds.consecutiveMissPolls,
              timestamp: cache.timestamp,
            });
          }
        } else {
          this.consecutiveZeroHits.set(cache.cacheName, 0);
        }
      }

      // 5. Latency spike
      if (cache.averageGetTime > 0 && cache.averageGetTime > this.thresholds.latencyMaxMs) {
        addAlert({
          type: 'latencySpike',
          cacheName: cache.cacheName,
          message: `${cache.cacheName}: avg get time ${cache.averageGetTime.toFixed(1)}ms exceeds ${this.thresholds.latencyMaxMs}ms threshold`,
          value: cache.averageGetTime,
          threshold: this.thresholds.latencyMaxMs,
          timestamp: cache.timestamp,
        });
      }

      this.previousMetrics.set(cache.cacheName, { ...cache });
    }

    // Update active keys — clear alerts whose conditions resolved
    this.activeAlertKeys = currentKeys;

    return { newAlerts, activeAlerts };
  }

  getActiveAlertKeys(): Set<string> {
    return new Set(this.activeAlertKeys);
  }

  clearAlerts(): void {
    this.activeAlertKeys.clear();
    this.consecutiveZeroHits.clear();
    this.previousMetrics.clear();
  }
}
