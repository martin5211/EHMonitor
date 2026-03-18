import { fetchCustom, fetchMapped } from '../src/httpClient';
import * as http from 'http';

// Create a local test server
let server: http.Server;
let serverPort: number;

function startServer(responseBody: string): Promise<void> {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(responseBody);
    });
    server.listen(0, () => {
      const addr = server.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolve();
    });
  });
}

afterEach((done) => {
  if (server) {
    server.close(done);
  } else {
    done();
  }
});

describe('httpClient - fetchCustom', () => {
  it('should parse JSON cache data', async () => {
    const data = JSON.stringify({
      myCache: { hits: 100, misses: 20, size: 50, averageGetTime: 1.5 }
    });
    await startServer(data);

    const metrics = await fetchCustom(`http://localhost:${serverPort}/`);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].cacheName).toBe('myCache');
    expect(metrics[0].hitCount).toBe(100);
    expect(metrics[0].missCount).toBe(20);
    expect(metrics[0].hitRatio).toBeCloseTo(100 / 120);
    expect(metrics[0].size).toBe(50);
  });

  it('should handle multiple caches', async () => {
    const data = JSON.stringify({
      cache1: { hits: 10, misses: 5 },
      cache2: { hits: 200, misses: 0 }
    });
    await startServer(data);

    const metrics = await fetchCustom(`http://localhost:${serverPort}/`);
    expect(metrics).toHaveLength(2);
  });
});

describe('httpClient - fetchMapped', () => {
  it('should extract values via regex mapping', async () => {
    const body = 'cache_hits=42 cache_misses=8 cache_size=100';
    await startServer(body);

    const mapping = {
      hitCount: 'cache_hits=(\\d+)',
      missCount: 'cache_misses=(\\d+)',
      size: 'cache_size=(\\d+)'
    };

    const metrics = await fetchMapped(`http://localhost:${serverPort}/`, mapping);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].hitCount).toBe(42);
    expect(metrics[0].missCount).toBe(8);
    expect(metrics[0].size).toBe(100);
    expect(metrics[0].hitRatio).toBeCloseTo(42 / 50);
  });

  it('should return zeros for non-matching patterns', async () => {
    await startServer('nothing here');

    const mapping = { hitCount: 'hits=(\\d+)' };
    const metrics = await fetchMapped(`http://localhost:${serverPort}/`, mapping);
    expect(metrics[0].hitCount).toBe(0);
  });
});
