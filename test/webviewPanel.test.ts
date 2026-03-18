import * as vscode from 'vscode';
import { DashboardPanel } from '../src/webviewPanel';
import { MonitorController } from '../src/monitorController';

function makeMockPanel() {
  return {
    webview: {
      html: '',
      postMessage: jest.fn(),
      onDidReceiveMessage: jest.fn(),
      asWebviewUri: jest.fn((uri: any) => uri),
      cspSource: 'https://test.csp'
    },
    reveal: jest.fn(),
    onDidDispose: jest.fn(),
    dispose: jest.fn()
  };
}

describe('DashboardPanel', () => {
  let controller: MonitorController;
  let mockContext: any;

  beforeEach(() => {
    jest.clearAllMocks();
    DashboardPanel.currentPanel = undefined;
    DashboardPanel.init({ appendLine: jest.fn() } as any);
    (vscode.window.createWebviewPanel as jest.Mock).mockReturnValue(makeMockPanel());
    const statusBarItem = {
      text: '', command: '', show: jest.fn(), hide: jest.fn(), dispose: jest.fn()
    } as any;
    mockContext = {
      subscriptions: [],
      extensionUri: { fsPath: '/test' },
      workspaceState: { get: jest.fn(), update: jest.fn() }
    };
    controller = new MonitorController(mockContext, statusBarItem, { appendLine: jest.fn() } as any);
  });

  it('should create a webview panel', () => {
    const extensionUri = vscode.Uri.file('/test');
    DashboardPanel.createOrShow(extensionUri, controller, mockContext);
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      'ehMonitorDashboard.v2',
      'EH Monitor Dashboard',
      vscode.ViewColumn.Two,
      expect.objectContaining({
        enableScripts: true,
        retainContextWhenHidden: true
      })
    );
  });

  it('should reuse existing panel on second call', () => {
    const extensionUri = vscode.Uri.file('/test');
    const mockPanel = makeMockPanel();
    // Simulate an already-open panel
    DashboardPanel.currentPanel = { panel: mockPanel } as any;
    DashboardPanel.createOrShow(extensionUri, controller, mockContext);
    expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
    expect(mockPanel.reveal).toHaveBeenCalled();
  });
});
