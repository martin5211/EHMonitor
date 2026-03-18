import * as http from 'http';
import * as https from 'https';
import { CacheMetrics, EndpointMapping } from './monitorController';

export function httpGet(url: string, timeoutMs = 10000): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`HTTP request timed out after ${timeoutMs}ms: ${url}`));
    });
    req.setTimeout(timeoutMs);
  });
}

function defaultMetric(cacheName: string): CacheMetrics {
  return {
    cacheName,
    timestamp: Date.now(),
    hitCount: 0,
    missCount: 0,
    hitRatio: 0,
    putCount: 0,
    removalCount: 0,
    evictionCount: 0,
    expirationCount: 0,
    size: 0,
    heapBytes: 0,
    offHeapBytes: 0,
    diskBytes: 0,
    averageGetTime: 0
  };
}

export async function fetchCustom(url: string): Promise<CacheMetrics[]> {
  const raw = await httpGet(url);
  let json: Record<string, any>;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON from endpoint: ${raw.substring(0, 200)}`);
  }
  const metrics: CacheMetrics[] = [];

  for (const [cacheName, values] of Object.entries(json)) {
    const v = values as Record<string, number>;
    const hits = v.hits || v.hitCount || 0;
    const misses = v.misses || v.missCount || 0;
    const total = hits + misses;
    metrics.push({
      ...defaultMetric(cacheName),
      hitCount: hits,
      missCount: misses,
      hitRatio: total > 0 ? hits / total : 0,
      putCount: v.puts || v.putCount || 0,
      removalCount: v.removals || v.removalCount || 0,
      evictionCount: v.evictions || v.evictionCount || 0,
      expirationCount: v.expirations || v.expirationCount || 0,
      size: v.size || 0,
      heapBytes: v.heapBytes || 0,
      offHeapBytes: v.offHeapBytes || 0,
      diskBytes: v.diskBytes || 0,
      averageGetTime: v.averageGetTime || 0
    });
  }

  return metrics;
}

export async function fetchMapped(url: string, mapping: EndpointMapping): Promise<CacheMetrics[]> {
  const raw = await httpGet(url);
  const metric = defaultMetric('mapped');

  for (const [field, pattern] of Object.entries(mapping)) {
    const regex = new RegExp(pattern);
    const match = raw.match(regex);
    if (match && match[1]) {
      const value = parseFloat(match[1]);
      if (!isNaN(value) && field in metric) {
        (metric as any)[field] = value;
      }
    }
  }

  const total = metric.hitCount + metric.missCount;
  metric.hitRatio = total > 0 ? metric.hitCount / total : 0;

  return [metric];
}
