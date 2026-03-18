import * as vscode from 'vscode';
import { activate } from '../src/extension';

describe('Status Bar', () => {
  let context: any;

  beforeEach(() => {
    jest.clearAllMocks();
    const stateStore: Record<string, any> = {};
    const makeState = () => ({
      get: jest.fn((key: string) => stateStore[key]),
      update: jest.fn((key: string, value: any) => { stateStore[key] = value; }),
      keys: jest.fn(() => Object.keys(stateStore))
    });
    context = { subscriptions: [], extensionUri: { fsPath: '/test' }, globalState: makeState(), workspaceState: makeState() };
  });

  it('should create status bar item aligned right with priority 100', () => {
    activate(context);
    expect(vscode.window.createStatusBarItem).toHaveBeenCalledWith(
      vscode.StatusBarAlignment.Right,
      100
    );
  });

  it('should set initial status bar text to Idle', () => {
    activate(context);
    const mockItem = (vscode.window.createStatusBarItem as jest.Mock).mock.results[0].value;
    expect(mockItem.text).toBe('$(pulse) EH Monitor: Idle');
  });

  it('should set status bar command to showDashboard', () => {
    activate(context);
    const mockItem = (vscode.window.createStatusBarItem as jest.Mock).mock.results[0].value;
    expect(mockItem.command).toBe('ehMonitor.showDashboard');
  });

  it('should call show() on the status bar item', () => {
    activate(context);
    const mockItem = (vscode.window.createStatusBarItem as jest.Mock).mock.results[0].value;
    expect(mockItem.show).toHaveBeenCalled();
  });
});
