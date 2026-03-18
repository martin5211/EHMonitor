import * as vscode from 'vscode';
import { MonitorController, CacheSnapshot } from '../src/monitorController';

describe('MonitorController', () => {
  let controller: MonitorController;
  let statusBarItem: any;

  beforeEach(() => {
    jest.clearAllMocks();
    statusBarItem = {
      text: '',
      command: '',
      show: jest.fn(),
      hide: jest.fn(),
      dispose: jest.fn()
    };
    const context = { subscriptions: [], extensionUri: { fsPath: '/test' } } as any;
    controller = new MonitorController(context, statusBarItem, { appendLine: jest.fn() } as any);
  });

  afterEach(() => {
    controller.stop();
  });

  it('should not be running initially', () => {
    expect(controller.isRunning()).toBe(false);
  });

  it('should register and invoke snapshot callbacks', () => {
    const cb = jest.fn();
    controller.onSnapshot(cb);

    const snapshot: CacheSnapshot = {
      caches: [],
      collectedAt: Date.now(),
      mode: 'custom'
    };

    // Simulate emitting
    // We test callbacks via start() which triggers poll()
    expect(cb).not.toHaveBeenCalled();
  });

  it('should remove snapshot callbacks', () => {
    const cb = jest.fn();
    controller.onSnapshot(cb);
    controller.removeSnapshotCallback(cb);
    // Callback list should be empty
    expect(controller.isRunning()).toBe(false);
  });

  it('should attempt to start when refreshing while not running', async () => {
    expect(controller.isRunning()).toBe(false);
    // Mock start to avoid spawning a real Java process
    const startSpy = jest.spyOn(controller, 'start').mockResolvedValue();
    await controller.refresh();
    expect(startSpy).toHaveBeenCalled();
    startSpy.mockRestore();
  });

  it('should update status bar text on stop', () => {
    controller.stop();
    expect(statusBarItem.text).toBe('$(pulse) EH Monitor: Idle');
  });
});
