import { ChildProcess, spawn, execFileSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { CacheMetrics, CacheProvider } from './monitorController';

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function findJavaExecutable(configuredPath?: string): string {
  if (configuredPath) {
    return configuredPath;
  }
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const bin = path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    if (fs.existsSync(bin)) {
      return bin;
    }
  }
  return 'java';
}

function findJavacExecutable(javaExe: string): string {
  // Derive javac path from java path
  const dir = path.dirname(javaExe);
  const javacName = process.platform === 'win32' ? 'javac.exe' : 'javac';
  if (dir !== '.' && dir !== '') {
    const javacPath = path.join(dir, javacName);
    if (fs.existsSync(javacPath)) {
      return javacPath;
    }
  }
  return 'javac';
}

function getJarPath(): string {
  // When running as extension, __dirname is 'out/', jar is in 'assets/'
  return path.join(__dirname, '..', 'assets', 'jmx-bridge.jar');
}

function getSourcePath(): string {
  return path.join(__dirname, '..', 'jmx-bridge', 'JmxBridge.java');
}

function getCompiledClassDir(): string {
  return path.join(__dirname, '..', 'jmx-bridge', 'out');
}

/**
 * Compile JmxBridge.java with the user's own javac so the class file
 * version matches their runtime. Returns the classpath to use with -cp.
 */
function compileFromSource(javaExe: string): string {
  const sourcePath = getSourcePath();
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`JMX bridge source not found at ${sourcePath}. Please reinstall the extension.`);
  }
  const outDir = getCompiledClassDir();
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  const javac = findJavacExecutable(javaExe);
  execFileSync(javac, ['-d', outDir, sourcePath], { timeout: 30000 });
  return outDir;
}

export class JmxClient {
  private process: ChildProcess | null = null;
  private host: string;
  private port: number;
  private detectedVersion: '2.x' | '3.x' | null | undefined;
  private pendingRequests = new Map<number, PendingRequest>();
  private requestId = 0;
  private buffer = '';
  private javaPath?: string;
  private javaOpts: string;
  private maxBufferSize: number;
  private static readonly REQUEST_TIMEOUT = 15000;

  constructor(host: string, port: number, javaPath?: string, javaOpts = '', maxBufferSize = 10 * 1024 * 1024) {
    this.host = host;
    this.port = port;
    this.javaPath = javaPath;
    this.javaOpts = javaOpts;
    this.maxBufferSize = maxBufferSize;
  }

  public async connect(): Promise<void> {
    const java = findJavaExecutable(this.javaPath);
    const jarPath = getJarPath();

    if (!fs.existsSync(jarPath)) {
      throw new Error(`JMX bridge JAR not found at ${jarPath}. Please rebuild the extension.`);
    }

    try {
      await this.spawnBridge(java, ['-jar', jarPath]);
    } catch (err: any) {
      if (err.message && err.message.includes('UnsupportedClassVersionError')) {
        // Pre-built JAR targets a different Java version — recompile from source
        const classDir = compileFromSource(java);
        await this.spawnBridge(java, ['-cp', classDir, 'JmxBridge']);
      } else {
        throw err;
      }
    }
  }

  private spawnBridge(java: string, javaArgs: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const jvmOpts = this.javaOpts ? this.javaOpts.split(/\s+/).filter(s => s) : [];
      const args = [...jvmOpts, ...javaArgs, '--host', this.host, '--port', String(this.port)];
      const proc = spawn(java, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let connected = false;
      let stderrData = '';

      proc.stderr!.on('data', (data: Buffer) => {
        stderrData += data.toString();
      });

      proc.on('error', (err: Error) => {
        if (!connected) {
          if (err.message.includes('ENOENT')) {
            reject(new Error(
              'Java runtime not found. Install a JDK or set ehMonitor.jmx.javaPath in VS Code settings.'
            ));
          } else {
            reject(new Error(`Failed to start JMX bridge: ${err.message}`));
          }
        } else {
          this.handleProcessExit('Process error: ' + err.message);
        }
      });

      proc.on('exit', (code: number | null) => {
        if (!connected) {
          reject(new Error(`JMX bridge exited with code ${code}. ${stderrData}`));
        } else {
          this.handleProcessExit(`Process exited with code ${code}`);
        }
      });

      proc.stdout!.on('data', (data: Buffer) => {
        this.buffer += data.toString();
        if (this.buffer.length > this.maxBufferSize) {
          this.buffer = '';
          this.rejectAllPending('JMX bridge output buffer exceeded maximum size');
          proc.kill();
          return;
        }
        const lines = this.buffer.split('\n');
        this.buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const msg = JSON.parse(trimmed);

            if (!connected) {
              if (msg.status === 'connected') {
                connected = true;
                clearTimeout(connectTimeout);
                this.process = proc;
                resolve();
              } else if (msg.error) {
                clearTimeout(connectTimeout);
                reject(new Error(msg.error));
                proc.kill();
              }
              continue;
            }

            if (msg.id !== undefined) {
              const pending = this.pendingRequests.get(msg.id);
              if (pending) {
                this.pendingRequests.delete(msg.id);
                clearTimeout(pending.timer);
                if (msg.error) {
                  pending.reject(new Error(msg.error));
                } else {
                  pending.resolve(msg.result);
                }
              }
            }
          } catch {
            // Skip malformed lines
          }
        }
      });

      // Timeout for initial connection
      const connectTimeout = setTimeout(() => {
        if (!connected) {
          proc.kill();
          reject(new Error('JMX bridge connection timed out'));
        }
      }, 10000);
    });
  }

  public disconnect(): void {
    if (this.process) {
      try {
        this.sendRaw({ cmd: 'quit' });
      } catch {
        // ignore write errors during shutdown
      }
      this.process.kill();
      this.process = null;
    }
    this.rejectAllPending('Disconnected');
    this.detectedVersion = undefined;
    this.buffer = '';
  }

  public async getAttributes(mbean: string): Promise<Record<string, any>> {
    if (!this.process) {
      throw new Error('Not connected');
    }
    const result = await this.sendRequest({ cmd: 'getAttributes', mbean });
    return result || {};
  }

  public async listDomains(): Promise<string[]> {
    if (!this.process) {
      throw new Error('Not connected');
    }
    const result = await this.sendRequest({ cmd: 'listDomains' });
    return result || [];
  }

  public async readMetrics(cacheProvider: CacheProvider = 'ehcache'): Promise<{ metrics: CacheMetrics[]; version: '2.x' | '3.x'; cacheProvider: CacheProvider }> {
    if (!this.process) {
      throw new Error('Not connected');
    }

    if (cacheProvider === 'caffeine') {
      const metrics = await this.readCaffeineMetrics();
      return { metrics, version: '3.x', cacheProvider: 'caffeine' };
    }

    if (this.detectedVersion === undefined) {
      this.detectedVersion = await this.detectVersion();
    }

    // Auto-detect Caffeine as fallback when no EHCache MBeans found
    if (this.detectedVersion === null) {
      const jcacheBeans = await this.queryMBeans('javax.cache:type=CacheStatistics,*');
      const micrometerBeans = jcacheBeans.length === 0 ? await this.queryMBeans('metrics:*') : [];
      if (jcacheBeans.length > 0 || micrometerBeans.length > 0) {
        const metrics = await this.readCaffeineMetrics();
        return { metrics, version: '3.x', cacheProvider: 'caffeine' };
      }
      // Default to 3.x if nothing detected
      this.detectedVersion = '3.x';
    }

    const metrics = this.detectedVersion === '2.x'
      ? await this.readV2Metrics()
      : await this.readV3Metrics();

    return { metrics, version: this.detectedVersion, cacheProvider: 'ehcache' };
  }

  private sendRequest(cmd: object): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.process) {
        reject(new Error('Not connected'));
        return;
      }
      const id = this.requestId++;
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error('JMX request timed out'));
      }, JmxClient.REQUEST_TIMEOUT);

      this.pendingRequests.set(id, { resolve, reject, timer });
      this.sendRaw({ ...cmd, id });
    });
  }

  private sendRaw(obj: object): void {
    if (this.process && this.process.stdin && !this.process.stdin.destroyed) {
      this.process.stdin.write(JSON.stringify(obj) + '\n');
    }
  }

  private handleProcessExit(reason: string): void {
    this.process = null;
    this.rejectAllPending(reason);
  }

  private rejectAllPending(reason: string): void {
    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }
    this.pendingRequests.clear();
  }

  private async detectVersion(): Promise<'2.x' | '3.x' | null> {
    const beans2x = await this.queryMBeans('net.sf.ehcache:*');
    if (beans2x.length > 0) {
      return '2.x';
    }
    const beans3x = await this.queryMBeans('org.ehcache:*');
    if (beans3x.length > 0) {
      return '3.x';
    }
    return null;
  }

  private async queryMBeans(pattern: string): Promise<any[]> {
    const result = await this.sendRequest({ cmd: 'queryMBeans', pattern });
    return result || [];
  }

  private async getAttribute(mbean: string, attribute: string): Promise<any> {
    return this.sendRequest({ cmd: 'getAttribute', mbean, attribute });
  }

  private async readV2Metrics(): Promise<CacheMetrics[]> {
    const beans = await this.queryMBeans('net.sf.ehcache:type=CacheStatistics,*');
    const metrics: CacheMetrics[] = [];

    for (const bean of beans) {
      const name = bean.objectName || bean.toString();
      const cacheNameMatch = name.match(/name=([^,]+)/);
      const cacheName = cacheNameMatch ? cacheNameMatch[1] : name;

      const [hits, misses, puts, removals, evictions, expirations, size] = await Promise.all([
        this.getAttribute(name, 'CacheHits').catch(() => 0),
        this.getAttribute(name, 'CacheMisses').catch(() => 0),
        this.getAttribute(name, 'CachePuts').catch(() => 0),
        this.getAttribute(name, 'CacheRemovals').catch(() => 0),
        this.getAttribute(name, 'CacheEvictions').catch(() => 0),
        this.getAttribute(name, 'CacheExpirations').catch(() => 0),
        this.getAttribute(name, 'ObjectCount').catch(() => 0),
      ]);

      const avgGetTime = await this.readEhcacheLatency(name);

      const total = (hits || 0) + (misses || 0);
      metrics.push({
        cacheName,
        timestamp: Date.now(),
        hitCount: hits || 0,
        missCount: misses || 0,
        hitRatio: total > 0 ? (hits || 0) / total : 0,
        putCount: puts || 0,
        removalCount: removals || 0,
        evictionCount: evictions || 0,
        expirationCount: expirations || 0,
        size: size || 0,
        heapBytes: 0,
        offHeapBytes: 0,
        diskBytes: 0,
        averageGetTime: avgGetTime
      });
    }

    return metrics;
  }

  /** Try all known EHCache latency attributes across MBean types. */
  private async readEhcacheLatency(statsBeanName: string): Promise<number> {
    const latencyAttrs = ['AverageGetTimeMillis', 'AverageGetTimeNanos', 'AverageGetTime',
                          'AverageGetTimeMostRecentSample', 'AverageGetTimeNanosMostRecentSample',
                          'AverageLatencyMillis', 'AverageLatency'];

    // Try CacheLatency MBean first (EHCache 2.10+)
    const latencyBeanName = statsBeanName.replace('type=CacheStatistics', 'type=CacheLatency');
    const latencyResult = await this.readLatencyFromBean(latencyBeanName, latencyAttrs);
    if (latencyResult > 0) { return latencyResult; }

    // Try on the CacheStatistics MBean itself
    const statsResult = await this.readLatencyFromBean(statsBeanName, latencyAttrs);
    if (statsResult > 0) { return statsResult; }

    // Try SampledCacheStatistics MBean (EHCache 2.x)
    const sampledName = statsBeanName.replace('type=CacheStatistics', 'type=SampledCacheStatistics');
    return this.readLatencyFromBean(sampledName, latencyAttrs);
  }

  private async readLatencyFromBean(beanName: string, attrs: string[]): Promise<number> {
    for (const attr of attrs) {
      const val = await this.getAttribute(beanName, attr).catch(() => null);
      if (val !== null && val !== undefined && Number(val) !== 0) {
        if (attr.includes('Nanos')) {
          return Number(val) / 1_000_000;
        }
        return Number(val);
      }
    }
    return 0;
  }

  private async readV3Metrics(): Promise<CacheMetrics[]> {
    const beans = await this.queryMBeans('org.ehcache:type=CacheStatistics,*');
    const metrics: CacheMetrics[] = [];

    for (const bean of beans) {
      const name = bean.objectName || bean.toString();
      const cacheNameMatch = name.match(/CacheManager=([^,]+),Cache=([^,]+)/);
      const cacheName = cacheNameMatch ? cacheNameMatch[2] : name;

      const [hits, misses, puts, removals, evictions, expirations] = await Promise.all([
        this.getAttribute(name, 'CacheHits').catch(() => 0),
        this.getAttribute(name, 'CacheMisses').catch(() => 0),
        this.getAttribute(name, 'CachePuts').catch(() => 0),
        this.getAttribute(name, 'CacheRemovals').catch(() => 0),
        this.getAttribute(name, 'CacheEvictions').catch(() => 0),
        this.getAttribute(name, 'CacheExpirations').catch(() => 0),
      ]);

      const avgGetTime = await this.readEhcacheLatency(name);

      const total = (hits || 0) + (misses || 0);
      metrics.push({
        cacheName,
        timestamp: Date.now(),
        hitCount: hits || 0,
        missCount: misses || 0,
        hitRatio: total > 0 ? (hits || 0) / total : 0,
        putCount: puts || 0,
        removalCount: removals || 0,
        evictionCount: evictions || 0,
        expirationCount: expirations || 0,
        size: 0,
        heapBytes: 0,
        offHeapBytes: 0,
        diskBytes: 0,
        averageGetTime: avgGetTime
      });
    }

    return metrics;
  }

  private async readCaffeineMetrics(): Promise<CacheMetrics[]> {
    // Try JCache/JSR-107 MBeans first (javax.cache:type=CacheStatistics,*)
    const jcacheBeans = await this.queryMBeans('javax.cache:type=CacheStatistics,*');
    if (jcacheBeans.length > 0) {
      return this.readJCacheMetrics(jcacheBeans);
    }

    // Try Spring Boot / Micrometer MBeans (metrics:name=cache.*)
    return this.readMicrometerCacheMetrics();
  }

  private async readJCacheMetrics(beans: any[]): Promise<CacheMetrics[]> {
    const metrics: CacheMetrics[] = [];

    for (const bean of beans) {
      const name = bean.objectName || bean.toString();
      const cacheNameMatch = name.match(/Cache=([^,]+)/);
      const cacheName = cacheNameMatch ? cacheNameMatch[1] : name;

      const [hits, misses, puts, removals, evictions, hitPct] = await Promise.all([
        this.getAttribute(name, 'CacheHits').catch(() => 0),
        this.getAttribute(name, 'CacheMisses').catch(() => 0),
        this.getAttribute(name, 'CachePuts').catch(() => 0),
        this.getAttribute(name, 'CacheRemovals').catch(() => 0),
        this.getAttribute(name, 'CacheEvictions').catch(() => 0),
        this.getAttribute(name, 'CacheHitPercentage').catch(() => -1),
      ]);

      const total = (hits || 0) + (misses || 0);
      const hitRatio = hitPct >= 0 ? hitPct / 100 : (total > 0 ? (hits || 0) / total : 0);
      metrics.push({
        cacheName,
        timestamp: Date.now(),
        hitCount: hits || 0,
        missCount: misses || 0,
        hitRatio,
        putCount: puts || 0,
        removalCount: removals || 0,
        evictionCount: evictions || 0,
        expirationCount: 0,
        size: 0,
        heapBytes: 0,
        offHeapBytes: 0,
        diskBytes: 0,
        averageGetTime: 0
      });
    }

    return metrics;
  }

  private async readMicrometerCacheMetrics(): Promise<CacheMetrics[]> {
    const beans = await this.queryMBeans('metrics:*');
    if (beans.length === 0) {
      return [];
    }

    // Group beans by cache, extracting metric type and result tag
    interface MBeanEntry { objName: string; metric: string; resultTag?: string }
    const cacheMap = new Map<string, MBeanEntry[]>();

    for (const bean of beans) {
      const objName = bean.objectName || bean.toString();

      const nameMatch = objName.match(/name=([^,]+)/);
      if (!nameMatch) { continue; }
      const fullName = nameMatch[1];

      const parsed = fullName.match(/^(cache\w+)\.cache\.([^.]+)\./);
      if (!parsed) { continue; }
      const [, metric, cacheName] = parsed;

      // Extract hit or miss if present
      const resultMatch = fullName.match(/\.result\.(\w+)$/);
      const resultTag = resultMatch ? resultMatch[1] : undefined;

      if (!cacheMap.has(cacheName)) {
        cacheMap.set(cacheName, []);
      }
      cacheMap.get(cacheName)!.push({ objName, metric, resultTag });
    }

    const metrics: CacheMetrics[] = [];
    for (const [cacheName, entries] of cacheMap) {
      const findBean = (metric: string, resultTag?: string): string | undefined => {
        return entries.find(e =>
          e.metric === metric && e.resultTag === resultTag
        )?.objName;
      };

      const readCount = async (objName: string | undefined): Promise<number> => {
        if (!objName) { return 0; }
        try {
          const val = await this.getAttribute(objName, 'Count').catch(() => null);
          if (val !== null && val !== undefined) { return Number(val) || 0; }
          const gauge = await this.getAttribute(objName, 'Value').catch(() => 0);
          return Number(gauge) || 0;
        } catch { return 0; }
      };

      const readMean = async (objName: string | undefined): Promise<number> => {
        if (!objName) { return 0; }
        try {
          // Timers expose Mean (in seconds for Micrometer)
          const val = await this.getAttribute(objName, 'Mean').catch(() => null);
          if (val !== null && val !== undefined) { return (Number(val) || 0) * 1000; } // convert s → ms
          return 0;
        } catch { return 0; }
      };

      const [hits, misses, puts, evictions, size, latency] = await Promise.all([
        readCount(findBean('cacheGets', 'hit')),
        readCount(findBean('cacheGets', 'miss')),
        readCount(findBean('cachePuts')),
        readCount(findBean('cacheEvictionWeight') || findBean('cacheEvictions')),
        readCount(findBean('cacheSize')),
        readMean(findBean('cacheLoad')),
      ]);

      const total = hits + misses;
      metrics.push({
        cacheName,
        timestamp: Date.now(),
        hitCount: hits,
        missCount: misses,
        hitRatio: total > 0 ? hits / total : 0,
        putCount: puts,
        removalCount: 0,
        evictionCount: evictions,
        expirationCount: 0,
        size,
        heapBytes: 0,
        offHeapBytes: 0,
        diskBytes: 0,
        averageGetTime: latency
      });
    }

    return metrics;
  }
}
