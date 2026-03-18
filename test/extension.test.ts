import * as vscode from 'vscode';
import { activate, deactivate } from '../src/extension';

describe('Extension', () => {
  let context: any;

  beforeEach(() => {
    const stateStore: Record<string, any> = {};
    const makeState = () => ({
      get: jest.fn((key: string) => stateStore[key]),
      update: jest.fn((key: string, value: any) => { stateStore[key] = value; }),
      keys: jest.fn(() => Object.keys(stateStore))
    });
    context = {
      subscriptions: [],
      extensionUri: { fsPath: '/test' },
      globalState: makeState(),
      workspaceState: makeState()
    };
  });

  it('should register all four commands on activate', () => {
    activate(context);
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith('ehMonitor.startMonitoring', expect.any(Function));
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith('ehMonitor.stopMonitoring', expect.any(Function));
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith('ehMonitor.showDashboard', expect.any(Function));
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith('ehMonitor.refreshCacheList', expect.any(Function));
  });

  it('should create a status bar item on activate', () => {
    activate(context);
    expect(vscode.window.createStatusBarItem).toHaveBeenCalledWith(vscode.StatusBarAlignment.Right, 100);
  });

  it('should add subscriptions to context', () => {
    activate(context);
    // output channel + status bar + 6 commands
    expect(context.subscriptions.length).toBe(8);
  });

  it('should deactivate without error', () => {
    activate(context);
    expect(() => deactivate()).not.toThrow();
  });
});
