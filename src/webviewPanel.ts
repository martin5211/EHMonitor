import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { MonitorController, CacheSnapshot } from './monitorController';

let log: vscode.OutputChannel;

export class DashboardPanel {
  public static currentPanel: DashboardPanel | undefined;
  private static readonly viewType = 'ehMonitorDashboard.v2';
  private static readonly historyKey = 'ehMonitor.chartHistory';

  public readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly controller: MonitorController;
  private readonly context: vscode.ExtensionContext;
  private readonly snapshotHandler: (snapshot: CacheSnapshot) => void;
  private disposed = false;

  public static init(outputChannel: vscode.OutputChannel): void {
    log = outputChannel;
  }

  public static createOrShow(extensionUri: vscode.Uri, controller: MonitorController, context: vscode.ExtensionContext): void {
    const column = vscode.ViewColumn.Two;

    if (DashboardPanel.currentPanel) {
      DashboardPanel.currentPanel.panel.reveal(column);
      return;
    }

    try {
      const panel = vscode.window.createWebviewPanel(
        DashboardPanel.viewType,
        'EH Monitor Dashboard',
        column,
        {
          enableScripts: true,
          retainContextWhenHidden: true
        }
      );

      DashboardPanel.currentPanel = new DashboardPanel(panel, extensionUri, controller, context);
    } catch (err: any) {
      log.appendLine(`Failed to create webview panel: ${err.message}`);
      vscode.window.showErrorMessage(`EH Monitor: Failed to open dashboard. Try reloading the window.`);
    }
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, controller: MonitorController, context: vscode.ExtensionContext) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.controller = controller;
    this.context = context;

    log.appendLine('Creating dashboard webview (inline mode)');
    this.panel.webview.html = this.getInlineHtml();

    this.panel.webview.onDidReceiveMessage((message) => {
      switch (message.command) {
        case 'refresh':
          this.controller.refresh();
          break;
        case 'saveHistory':
          this.context.workspaceState.update(DashboardPanel.historyKey, message.data);
          break;
        case 'clearHistory':
          this.context.workspaceState.update(DashboardPanel.historyKey, undefined);
          break;
        case 'stopMonitoring':
          this.controller.stop();
          log.appendLine('Monitoring stopped via Clear button');
          break;
        case 'toggleAlerts': {
          const config = vscode.workspace.getConfiguration('ehMonitor');
          config.update('alerts.enabled', message.enabled, vscode.ConfigurationTarget.Workspace);
          log.appendLine(`Alerts ${message.enabled ? 'enabled' : 'disabled'} via toggle`);
          break;
        }
        case 'log':
          log.appendLine(`[webview] ${message.text}`);
          break;
      }
    });

    // Send saved history to webview once it's ready
    const savedHistory = this.context.workspaceState.get<Record<string, any>>(DashboardPanel.historyKey);
    if (savedHistory) {
      this.postMessage({ type: 'restoreHistory', data: savedHistory });
    }

    // Send initial settings to webview
    const ehConfig = vscode.workspace.getConfiguration('ehMonitor');
    const alertsEnabled = ehConfig.get<boolean>('alerts.enabled', true);
    const chartDisplayPoints = ehConfig.get<number>('chartDisplayPoints', 60);
    this.postMessage({ type: 'alertsState', enabled: alertsEnabled });
    this.postMessage({ type: 'configUpdate', chartDisplayPoints });

    this.snapshotHandler = (snapshot: CacheSnapshot, alerts?: any[]) => {
      if (!this.disposed) {
        this.postMessage({ type: 'snapshot', data: snapshot, alerts: alerts || [] });
      }
    };
    this.controller.onSnapshot(this.snapshotHandler);

    this.panel.onDidDispose(() => this.dispose());
    log.appendLine('Dashboard webview created');
  }

  private postMessage(message: any): void {
    if (!this.disposed) {
      this.postMessage(message);
    }
  }

  private dispose(): void {
    this.disposed = true;
    this.controller.removeSnapshotCallback(this.snapshotHandler);
    this.controller.stop();
    DashboardPanel.currentPanel = undefined;
    log.appendLine('Dashboard webview disposed, monitoring stopped');
  }

  private getInlineHtml(): string {
    const nonce = getNonce();
    const assetsPath = path.join(this.extensionUri.fsPath, 'assets');

    // Read scripts and inline them — no external resource loading needed
    let chartJs = '';
    try {
      chartJs = fs.readFileSync(path.join(assetsPath, 'chart.umd.js'), 'utf8');
    } catch (e: any) {
      log.appendLine(`Failed to read chart.umd.js: ${e.message}`);
    }

    let dashboardJs = '';
    try {
      dashboardJs = fs.readFileSync(path.join(assetsPath, 'dashboard.js'), 'utf8');
    } catch (e: any) {
      log.appendLine(`Failed to read dashboard.js: ${e.message}`);
    }

    let htmlTemplate = '';
    try {
      htmlTemplate = fs.readFileSync(path.join(assetsPath, 'dashboard.html'), 'utf8');
    } catch (e: any) {
      log.appendLine(`Failed to read dashboard.html: ${e.message}`);
      return `<!DOCTYPE html><html><body><h1>Error</h1><p>${e.message}</p></body></html>`;
    }

    // Replace external script tags with inline scripts
    htmlTemplate = htmlTemplate.replace(
      /<script nonce="{{nonce}}" src="{{chartJsUri}}"><\/script>/,
      `<script nonce="{{nonce}}">\n${chartJs}\n</script>`
    );
    htmlTemplate = htmlTemplate.replace(
      /<script nonce="{{nonce}}" src="{{jsUri}}"><\/script>/,
      `<script nonce="{{nonce}}">\n${dashboardJs}\n</script>`
    );

    // Remove worker-src and cspSource since we don't load external resources
    htmlTemplate = htmlTemplate.replace(/{{nonce}}/g, nonce);
    htmlTemplate = htmlTemplate.replace(/{{cspSource}}/g, "'self'");

    return htmlTemplate;
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
