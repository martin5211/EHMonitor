import * as vscode from 'vscode';
import { JmxClient } from './jmxClient';
import { fetchCustom, fetchMapped } from './httpClient';
import { AlertEngine, Alert } from './alertEngine';

export interface CacheMetrics {
  cacheName: string;
  timestamp: number;
  hitCount: number;
  missCount: number;
  hitRatio: number;
  putCount: number;
  removalCount: number;
  evictionCount: number;
  expirationCount: number;
  size: number;
  heapBytes: number;
  offHeapBytes: number;
  diskBytes: number;
  averageGetTime: number;
}

export interface CacheSnapshot {
  caches: CacheMetrics[];
  collectedAt: number;
  mode: MonitorMode;
  ehcacheVersion?: '2.x' | '3.x';
  cacheProvider?: CacheProvider;
}

export type MonitorMode = 'jmx' | 'custom' | 'mapped';

export type CacheProvider = 'ehcache' | 'caffeine';

export type EndpointMapping = Record<string, string>;

export class MonitorController {
  private timer: ReturnType<typeof setInterval> | undefined;
  private jmxClient: JmxClient | undefined;
  private running = false;
  private starting = false;
  private consecutiveErrors = 0;
  private static readonly WARN_AFTER_ERRORS = 3;
  private static readonly STOP_AFTER_ERRORS = 5;
  private readonly context: vscode.ExtensionContext;
  private readonly statusBarItem: vscode.StatusBarItem;
  private readonly log: vscode.OutputChannel;
  private readonly alertEngine = new AlertEngine();
  private onSnapshotCallbacks: Array<(snapshot: CacheSnapshot, alerts?: Alert[]) => void> = [];

  constructor(context: vscode.ExtensionContext, statusBarItem: vscode.StatusBarItem, log: vscode.OutputChannel) {
    this.context = context;
    this.statusBarItem = statusBarItem;
    this.log = log;
  }

  public onSnapshot(callback: (snapshot: CacheSnapshot, alerts?: Alert[]) => void): void {
    this.onSnapshotCallbacks.push(callback);
  }

  public removeSnapshotCallback(callback: (snapshot: CacheSnapshot, alerts?: Alert[]) => void): void {
    this.onSnapshotCallbacks = this.onSnapshotCallbacks.filter(cb => cb !== callback);
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async start(): Promise<void> {
    if (this.starting) { return; }
    if (this.running) {
      this.log.appendLine('Restarting (stop + start)');
      this.stop();
    }

    this.starting = true;
    try {
      const config = vscode.workspace.getConfiguration('ehMonitor');
      const mode = config.get<MonitorMode>('mode', 'jmx');
      const pollInterval = config.get<number>('pollInterval', 2000);
      this.log.appendLine(`Starting in ${mode} mode, poll=${pollInterval}ms`);

      this.statusBarItem.text = '$(pulse) EH Monitor: Connecting...';

      if (mode === 'jmx') {
        const host = config.get<string>('jmx.host', 'localhost');
        const port = config.get<number>('jmx.port', 9999);
        const javaPath = config.get<string>('jmx.javaPath', '') || undefined;
        const javaOpts = config.get<string>('jmx.javaOpts', '');
        const maxBufferMB = config.get<number>('jmx.maxBufferSizeMB', 10);
        this.log.appendLine(`Connecting JMX to ${host}:${port}`);
        this.jmxClient = new JmxClient(host, port, javaPath, javaOpts, maxBufferMB * 1024 * 1024);
        try {
          await this.jmxClient.connect();
          this.log.appendLine('JMX connected');
        } catch (err: any) {
          this.log.appendLine(`JMX connection failed: ${err.message}`);
          vscode.window.showErrorMessage(`JMX connection failed: ${err.message}`);
          this.stop();
          return;
        }
      }

      this.running = true;
      this.consecutiveErrors = 0;
      this.statusBarItem.text = '$(pulse) EH Monitor: Running';

      this.timer = setInterval(() => this.poll(), pollInterval);
      await this.poll();

      vscode.window.showInformationMessage(`EH Monitor started in ${mode} mode.`);
    } finally {
      this.starting = false;
    }
  }

  public stop(): void {
    this.log.appendLine('Stopping');
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.jmxClient) {
      this.jmxClient.disconnect();
      this.jmxClient = undefined;
    }
    this.running = false;
    this.statusBarItem.text = '$(pulse) EH Monitor: Idle';
  }

  public async listDomains(): Promise<string[]> {
    if (!this.jmxClient) {
      throw new Error('JMX client not connected. Start monitoring in JMX mode first.');
    }
    return this.jmxClient.listDomains();
  }

  public async queryMBeans(pattern: string): Promise<string[]> {
    if (!this.jmxClient) {
      throw new Error('JMX client not connected. Start monitoring in JMX mode first.');
    }
    const beans = await (this.jmxClient as any).queryMBeans(pattern);
    return beans.map((b: any) => b.objectName || String(b));
  }

  public async getAttributes(mbean: string): Promise<Record<string, any>> {
    if (!this.jmxClient) {
      throw new Error('JMX client not connected. Start monitoring in JMX mode first.');
    }
    return this.jmxClient.getAttributes(mbean);
  }

  public async refresh(): Promise<void> {
    if (!this.running) {
      this.log.appendLine('Refresh: not running, attempting to start');
      await this.start();
      if (!this.running) {
        return;
      }
    }
    await this.poll();
    vscode.window.showInformationMessage('Cache list refreshed.');
  }

  private async poll(): Promise<void> {
    try {
      const config = vscode.workspace.getConfiguration('ehMonitor');
      const mode = config.get<MonitorMode>('mode', 'jmx');
      const cacheProvider = config.get<CacheProvider>('cacheProvider', 'ehcache');
      const cacheFilter = config.get<string[]>('cacheFilter', []);

      let snapshot: CacheSnapshot;

      switch (mode) {
        case 'jmx':
          snapshot = await this.pollJmx(cacheProvider);
          break;
        case 'custom':
          snapshot = await this.pollCustom(config);
          break;
        case 'mapped':
          snapshot = await this.pollMapped(config);
          break;
        default:
          return;
      }

      if (cacheFilter.length > 0) {
        snapshot.caches = snapshot.caches.filter(c => cacheFilter.includes(c.cacheName));
      }

      this.log.appendLine(`Poll: ${snapshot.caches.length} cache(s) [${snapshot.caches.map(c => c.cacheName).join(', ')}]`);

      // Alert detection
      let activeAlerts: Alert[] = [];
      const alertsEnabled = config.get<boolean>('alerts.enabled', true);
      if (alertsEnabled) {
        try {
          this.alertEngine.updateThresholds({
            hitRatioMin: config.get('alerts.hitRatioMin', 0.5),
            evictionSpikePercent: config.get('alerts.evictionSpikePercent', 50),
            latencyMaxMs: config.get('alerts.latencyMaxMs', 100),
            consecutiveMissPolls: config.get('alerts.consecutiveMissPolls', 3),
          });
          const result = this.alertEngine.evaluate(snapshot);
          activeAlerts = result.activeAlerts;
          for (const a of result.newAlerts) {
            this.log.appendLine(`Alert: ${a.message}`);
            vscode.window.showWarningMessage(`EH Monitor: ${a.message}`);
          }
        } catch (alertErr: any) {
          this.log.appendLine(`Alert evaluation error: ${alertErr.message}`);
        }
      }

      this.emitSnapshot(snapshot, activeAlerts);
      this.consecutiveErrors = 0;
    } catch (err: any) {
      this.consecutiveErrors++;
      this.log.appendLine(`Poll error (${this.consecutiveErrors}): ${err.message}`);
      if (this.consecutiveErrors === MonitorController.WARN_AFTER_ERRORS) {
        this.statusBarItem.text = '$(warning) EH Monitor: Errors';
        vscode.window.showWarningMessage(`EH Monitor: ${this.consecutiveErrors} consecutive poll failures. ${err.message}`);
      } else if (this.consecutiveErrors >= MonitorController.STOP_AFTER_ERRORS) {
        vscode.window.showErrorMessage(`EH Monitor: Monitoring stopped after ${this.consecutiveErrors} consecutive failures. ${err.message}`);
        this.stop();
      }
    }
  }

  private async pollJmx(cacheProvider: CacheProvider): Promise<CacheSnapshot> {
    if (!this.jmxClient) {
      throw new Error('JMX client not initialized');
    }
    const result = await this.jmxClient.readMetrics(cacheProvider);
    return {
      caches: result.metrics,
      collectedAt: Date.now(),
      mode: 'jmx',
      ehcacheVersion: result.cacheProvider === 'ehcache' ? result.version : undefined,
      cacheProvider: result.cacheProvider
    };
  }

  private async pollCustom(config: vscode.WorkspaceConfiguration): Promise<CacheSnapshot> {
    const url = config.get<string>('endpoint.url', '');
    if (!url) {
      throw new Error('No endpoint URL configured');
    }
    const caches = await fetchCustom(url);
    return {
      caches,
      collectedAt: Date.now(),
      mode: 'custom'
    };
  }

  private async pollMapped(config: vscode.WorkspaceConfiguration): Promise<CacheSnapshot> {
    const url = config.get<string>('endpoint.url', '');
    const mapping = config.get<EndpointMapping>('endpoint.mapping', {});
    if (!url) {
      throw new Error('No endpoint URL configured');
    }
    const caches = await fetchMapped(url, mapping);
    return {
      caches,
      collectedAt: Date.now(),
      mode: 'mapped'
    };
  }

  private emitSnapshot(snapshot: CacheSnapshot, alerts?: Alert[]): void {
    for (const cb of this.onSnapshotCallbacks) {
      try {
        cb(snapshot, alerts);
      } catch (err: any) {
        this.log.appendLine(`Snapshot callback error: ${err.message}`);
      }
    }
  }
}
