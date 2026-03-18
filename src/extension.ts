import * as vscode from 'vscode';
import { MonitorController } from './monitorController';
import { DashboardPanel } from './webviewPanel';

let controller: MonitorController | undefined;
let statusBarItem: vscode.StatusBarItem;
export let log: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext) {
  // Dispose leftover resources from a previous activation (e.g. extension update without restart)
  if (log) { log.dispose(); }
  if (controller) { controller.stop(); controller = undefined; }
  if (DashboardPanel.currentPanel) { DashboardPanel.currentPanel.panel.dispose(); }

  log = vscode.window.createOutputChannel('EH Monitor');
  context.subscriptions.push(log);

  log.appendLine(`[${new Date().toISOString()}] Activating EH Monitor`);

  // Always start with clean state
  const keys = context.workspaceState.keys();
  log.appendLine(`Clearing ${keys.length} workspaceState key(s)`);
  keys.forEach(key => {
    context.workspaceState.update(key, undefined);
  });

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.text = '$(pulse) EH Monitor: Idle';
  statusBarItem.command = 'ehMonitor.showDashboard';
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  controller = new MonitorController(context, statusBarItem, log);

  DashboardPanel.init(log);

  // Dispose stale panels from previous sessions to avoid service worker errors
  const disposeSerializer = {
    async deserializeWebviewPanel(panel: vscode.WebviewPanel) { panel.dispose(); }
  };
  vscode.window.registerWebviewPanelSerializer('ehMonitorDashboard', disposeSerializer);
  vscode.window.registerWebviewPanelSerializer('ehMonitorDashboard.v2', disposeSerializer);

  context.subscriptions.push(
    vscode.commands.registerCommand('ehMonitor.startMonitoring', async () => {
      log.appendLine('Command: startMonitoring');
      await controller!.start();
    }),
    vscode.commands.registerCommand('ehMonitor.stopMonitoring', () => {
      log.appendLine('Command: stopMonitoring');
      controller!.stop();
    }),
    vscode.commands.registerCommand('ehMonitor.showDashboard', async () => {
      log.appendLine('Command: showDashboard');
      DashboardPanel.createOrShow(context.extensionUri, controller!, context);
      if (!controller!.isRunning()) {
        await controller!.start();
      }
    }),
    vscode.commands.registerCommand('ehMonitor.refreshCacheList', () => {
      controller!.refresh();
    }),
    vscode.commands.registerCommand('ehMonitor.configure', () => {
      configureSettings();
    }),
    vscode.commands.registerCommand('ehMonitor.diagnostics', async () => {
      await runDiagnostics(controller!);
    })
  );

  log.appendLine('EH Monitor activated');
}

async function configureSettings(): Promise<void> {
  const provider = await vscode.window.showQuickPick(
    [
      { label: 'ehcache', description: 'Monitor EHCache (2.x / 3.x)' },
      { label: 'caffeine', description: 'Monitor Caffeine cache' }
    ],
    { placeHolder: 'Select cache provider' }
  );

  if (!provider) {
    return;
  }

  const config = vscode.workspace.getConfiguration('ehMonitor');
  await config.update('cacheProvider', provider.label, vscode.ConfigurationTarget.Workspace);

  const mode = await vscode.window.showQuickPick(
    [
      { label: 'jmx', description: 'Connect via JMX to a Java process' },
      { label: 'custom', description: 'HTTP endpoint returning JSON cache metrics' },
      { label: 'mapped', description: 'HTTP endpoint with regex field extraction' }
    ],
    { placeHolder: 'Select monitoring mode' }
  );

  if (!mode) {
    return;
  }

  await config.update('mode', mode.label, vscode.ConfigurationTarget.Workspace);

  if (mode.label === 'jmx') {
    const host = await vscode.window.showInputBox({
      prompt: 'JMX host',
      value: config.get<string>('jmx.host', 'localhost')
    });
    if (host) {
      await config.update('jmx.host', host, vscode.ConfigurationTarget.Workspace);
    }

    const portStr = await vscode.window.showInputBox({
      prompt: 'JMX port',
      value: String(config.get<number>('jmx.port', 9999))
    });
    if (portStr) {
      const port = parseInt(portStr, 10);
      if (!isNaN(port)) {
        await config.update('jmx.port', port, vscode.ConfigurationTarget.Workspace);
      }
    }
  } else {
    const url = await vscode.window.showInputBox({
      prompt: 'Endpoint URL',
      value: config.get<string>('endpoint.url', '') || 'http://localhost:8080/cache/metrics',
      placeHolder: 'http://localhost:8080/cache/metrics'
    });
    if (url) {
      await config.update('endpoint.url', url, vscode.ConfigurationTarget.Workspace);
    }

    if (mode.label === 'mapped') {
      const exampleMapping = {
        hitCount: '"hits"\\s*:\\s*(\\d+)',
        missCount: '"misses"\\s*:\\s*(\\d+)',
        size: '"size"\\s*:\\s*(\\d+)',
        averageGetTime: '"avgTime"\\s*:\\s*([\\d.]+)'
      };
      await config.update('endpoint.mapping', exampleMapping, vscode.ConfigurationTarget.Workspace);
      vscode.window.showInformationMessage('Example regex mapping has been added. Edit it in your workspace settings.');
    }
  }

  const intervalStr = await vscode.window.showInputBox({
    prompt: 'Poll interval (ms)',
    value: String(config.get<number>('pollInterval', 2000))
  });
  if (intervalStr) {
    const interval = parseInt(intervalStr, 10);
    if (!isNaN(interval) && interval >= 500) {
      await config.update('pollInterval', interval, vscode.ConfigurationTarget.Workspace);
    }
  }

  vscode.window.showInformationMessage(`EH Monitor configured for ${mode.label} mode.`);
}

async function runDiagnostics(ctrl: MonitorController): Promise<void> {
  if (!ctrl.isRunning()) {
    vscode.window.showWarningMessage('Start monitoring in JMX mode first, then run diagnostics.');
    return;
  }

  try {
    const domains = await ctrl.listDomains();
    domains.sort();

    const lines = ['=== JMX Domains ===', ...domains, ''];

    // Check for known cache-related domains
    const cacheRelated = domains.filter(d =>
      /cache|ehcache|caffeine|javax\.cache|metrics/i.test(d)
    );

    if (cacheRelated.length > 0) {
      lines.push('=== Cache-related domains ===', ...cacheRelated, '');
      // List MBeans in cache-related domains
      for (const domain of cacheRelated) {
        const beans = await ctrl.queryMBeans(domain + ':*');
        const cacheBeans = beans.filter(b => /cache/i.test(b));
        if (cacheBeans.length > 0) {
          lines.push(`--- ${domain} (${cacheBeans.length} cache MBeans) ---`);
          // Show cache beans — full attributes for Statistics MBeans, key attrs for others
          for (const b of cacheBeans) {
            lines.push('  ' + b);
            try {
              const attrs = await ctrl.getAttributes(b);
              const isStatsMBean = /cache/i.test(b);
              const keys = isStatsMBean
                ? Object.keys(attrs)
                : Object.keys(attrs).filter(k => k === 'Count' || k === 'Value' || k === 'Number');
              for (const k of keys) {
                lines.push(`    ${k} = ${attrs[k]}`);
              }
            } catch { /* skip */ }
          }
          lines.push('');
        }
      }
    } else {
      lines.push(
        '=== No cache-related MBeans found ===',
        '',
        'For Caffeine caches, add one of the following to your Java app:',
        '  - JCache adapter: com.github.benmanes.caffeine:jcache',
        '  - Micrometer JMX: io.micrometer:micrometer-registry-jmx',
        '',
        'For EHCache, ensure JMX statistics are enabled in your cache configuration.',
      );
    }

    // Also show what the poll actually returns
    try {
      const config = vscode.workspace.getConfiguration('ehMonitor');
      const cacheProvider = config.get<string>('cacheProvider', 'ehcache') as any;
      const result = await (ctrl as any).jmxClient?.readMetrics(cacheProvider);
      if (result && result.metrics) {
        lines.push('=== Poll result (readMetrics) ===');
        for (const m of result.metrics) {
          lines.push(`  ${m.cacheName}: hits=${m.hitCount} misses=${m.missCount} ratio=${(m.hitRatio * 100).toFixed(1)}% puts=${m.putCount} evictions=${m.evictionCount} size=${m.size}`);
        }
        lines.push('');
      }
    } catch (e: any) {
      lines.push(`=== Poll error: ${e.message} ===`, '');
    }

    const doc = await vscode.workspace.openTextDocument({
      content: lines.join('\n'),
      language: 'text'
    });
    await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
  } catch (err: any) {
    vscode.window.showErrorMessage(`Diagnostics failed: ${err.message}`);
  }
}

export function deactivate() {
  if (DashboardPanel.currentPanel) {
    DashboardPanel.currentPanel.panel.dispose();
  }
  if (controller) {
    controller.stop();
    controller = undefined;
  }
  if (log) {
    log.dispose();
  }
}
