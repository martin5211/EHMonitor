const registeredCommands: Record<string, (...args: any[]) => any> = {};

const vscodeWorkspace = {
  getConfiguration: jest.fn(() => ({
    get: jest.fn((key: string, defaultValue: any) => defaultValue)
  }))
};

const vscodeWindow = {
  createOutputChannel: jest.fn(() => ({
    appendLine: jest.fn(),
    dispose: jest.fn()
  })),
  registerWebviewPanelSerializer: jest.fn(),
  createStatusBarItem: jest.fn(() => ({
    text: '',
    command: '',
    show: jest.fn(),
    hide: jest.fn(),
    dispose: jest.fn()
  })),
  showInformationMessage: jest.fn(),
  showWarningMessage: jest.fn(),
  showErrorMessage: jest.fn(),
  showQuickPick: jest.fn(),
  showInputBox: jest.fn(),
  createWebviewPanel: jest.fn(() => ({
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
  }))
};

const StatusBarAlignment = { Left: 1, Right: 2 };
const ViewColumn = { One: 1, Two: 2, Three: 3 };
const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };

const Uri = {
  file: (path: string) => ({ fsPath: path, toString: () => path }),
  joinPath: (base: any, ...segments: string[]) => ({
    fsPath: [base.fsPath, ...segments].join('/'),
    toString: () => [base.fsPath, ...segments].join('/')
  })
};

const vscodeCommands = {
  registerCommand: jest.fn((id: string, handler: (...args: any[]) => any) => {
    registeredCommands[id] = handler;
    return { dispose: jest.fn() };
  }),
  executeCommand: jest.fn((id: string, ...args: any[]) => {
    if (registeredCommands[id]) { return registeredCommands[id](...args); }
  })
};

const vscodeExtensions = {
  getExtension: jest.fn(() => ({
    packageJSON: { version: '0.1.0' }
  }))
};

module.exports = {
  workspace: vscodeWorkspace,
  window: vscodeWindow,
  commands: vscodeCommands,
  extensions: vscodeExtensions,
  StatusBarAlignment,
  ViewColumn,
  ConfigurationTarget,
  Uri,
  ExtensionContext: jest.fn()
};
