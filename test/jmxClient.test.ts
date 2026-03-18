import { JmxClient } from '../src/jmxClient';
import { ChildProcess } from 'child_process';
import { EventEmitter, Readable, Writable } from 'stream';
import * as child_process from 'child_process';
import * as fs from 'fs';

// Mock child_process and fs
jest.mock('child_process');
jest.mock('fs');

const mockedSpawn = child_process.spawn as jest.MockedFunction<typeof child_process.spawn>;
const mockedExistsSync = fs.existsSync as jest.MockedFunction<typeof fs.existsSync>;

function createMockProcess(): ChildProcess {
  const proc = new EventEmitter() as ChildProcess;
  proc.stdin = new Writable({
    write(_chunk, _encoding, callback) { callback(); }
  }) as any;
  proc.stdout = new EventEmitter() as any;
  proc.stderr = new EventEmitter() as any;
  proc.kill = jest.fn();
  (proc as any).pid = 1234;
  return proc;
}

describe('JmxClient', () => {
  let mockProc: ChildProcess;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedExistsSync.mockReturnValue(true);
    mockProc = createMockProcess();
    mockedSpawn.mockReturnValue(mockProc);
  });

  it('should create a client with host and port', () => {
    const client = new JmxClient('localhost', 9999);
    expect(client).toBeDefined();
  });

  it('should throw when reading metrics without connection', async () => {
    const client = new JmxClient('localhost', 9999);
    await expect(client.readMetrics()).rejects.toThrow('Not connected');
  });

  it('should handle disconnect gracefully when not connected', () => {
    const client = new JmxClient('localhost', 9999);
    expect(() => client.disconnect()).not.toThrow();
  });

  it('should connect successfully when bridge reports connected', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();

    // Simulate the bridge printing connected status
    process.nextTick(() => {
      (mockProc.stdout as EventEmitter).emit('data', Buffer.from('{"status":"connected"}\n'));
    });

    await connectPromise;
    client.disconnect();
  });

  it('should reject connect when bridge reports error', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();

    process.nextTick(() => {
      (mockProc.stdout as EventEmitter).emit('data', Buffer.from('{"error":"Connection refused"}\n'));
    });

    await expect(connectPromise).rejects.toThrow('Connection refused');
  });

  it('should reject connect when process exits early', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();

    process.nextTick(() => {
      mockProc.emit('exit', 1);
    });

    await expect(connectPromise).rejects.toThrow(/exited with code 1/);
  });

  it('should reject connect when java not found (ENOENT)', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();

    process.nextTick(() => {
      const err = new Error('spawn java ENOENT');
      mockProc.emit('error', err);
    });

    await expect(connectPromise).rejects.toThrow(/Java runtime not found/);
  });

  it('should throw when JAR not found', async () => {
    mockedExistsSync.mockReturnValue(false);
    const client = new JmxClient('localhost', 9999);
    await expect(client.connect()).rejects.toThrow(/JAR not found/);
  });

  it('should send queryMBeans and receive results', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();
    process.nextTick(() => {
      (mockProc.stdout as EventEmitter).emit('data', Buffer.from('{"status":"connected"}\n'));
    });
    await connectPromise;

    // Intercept stdin writes to capture the request id
    let sentData = '';
    (mockProc.stdin as Writable).write = (chunk: any, encodingOrCb?: any, cb?: any) => {
      sentData += chunk.toString();
      const msg = JSON.parse(chunk.toString().trim());
      // Respond with result
      process.nextTick(() => {
        (mockProc.stdout as EventEmitter).emit('data',
          Buffer.from(JSON.stringify({ id: msg.id, result: [{ objectName: 'test:name=foo' }] }) + '\n')
        );
      });
      if (typeof encodingOrCb === 'function') encodingOrCb();
      else if (typeof cb === 'function') cb();
      return true;
    };

    const result = await (client as any).queryMBeans('test:*');
    expect(result).toEqual([{ objectName: 'test:name=foo' }]);
    client.disconnect();
  });

  it('should send getAttribute and receive result', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();
    process.nextTick(() => {
      (mockProc.stdout as EventEmitter).emit('data', Buffer.from('{"status":"connected"}\n'));
    });
    await connectPromise;

    (mockProc.stdin as Writable).write = (chunk: any, encodingOrCb?: any, cb?: any) => {
      const msg = JSON.parse(chunk.toString().trim());
      process.nextTick(() => {
        (mockProc.stdout as EventEmitter).emit('data',
          Buffer.from(JSON.stringify({ id: msg.id, result: 42 }) + '\n')
        );
      });
      if (typeof encodingOrCb === 'function') encodingOrCb();
      else if (typeof cb === 'function') cb();
      return true;
    };

    const result = await (client as any).getAttribute('test:name=foo', 'Value');
    expect(result).toBe(42);
    client.disconnect();
  });

  it('should reject pending requests on disconnect', async () => {
    const client = new JmxClient('localhost', 9999);
    const connectPromise = client.connect();
    process.nextTick(() => {
      (mockProc.stdout as EventEmitter).emit('data', Buffer.from('{"status":"connected"}\n'));
    });
    await connectPromise;

    // Don't respond to the request — just disconnect
    const queryPromise = (client as any).queryMBeans('test:*');
    client.disconnect();

    await expect(queryPromise).rejects.toThrow('Disconnected');
  });
});
