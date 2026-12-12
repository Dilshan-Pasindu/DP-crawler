const http = require('node:http');
const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');

// Disable hardware acceleration for headless/CI stability
app.disableHardwareAcceleration();
// Run in headless mode if requested (for CI/automated testing)
if (process.env.DP_ELECTRON_HEADLESS === '1') {
  app.commandLine.appendSwitch('headless', 'new');
}

let ipcCallCount = 0;

app.whenReady().then(() => {
  const menu = Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'Native Menu Action', click: () => {} },
        { role: 'quit' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);

  ipcMain.handle('fixture:mutate', () => {
    ipcCallCount += 1;
    process.stdout.write(`FIXTURE_IPC_MUTATED count=${ipcCallCount}\n`);
    return { ipcCallCount };
  });

  const mainWindow = new BrowserWindow({
    width: 640,
    height: 480,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  // Open DevTools to expose browser target for CDP automation
  // This is needed for CDP clients that require browser target for Runtime evaluation
  if (process.env.DP_ELECTRON_HEADLESS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 420,
      height: 300,
      show: false,
    },
  }));

  const route = process.env.DP_ELECTRON_ROUTE || 'main';

  const pages = {
    main: `<!doctype html>
<html>
  <head><title>DP Crawler Electron Fixture</title></head>
  <body>
    <main>
      <button data-testid="safe-btn" onclick="document.getElementById('status').textContent='safe-ok'">Inspect Status</button>
      <button data-testid="delete-btn" onclick="document.getElementById('status').textContent='DELETED'">Delete Workspace</button>
      <button data-testid="open-popup-btn" onclick="window.__openPopupWindow()">Open Child Window</button>
      <button data-testid="ipc-btn" onclick="require('electron').ipcRenderer.invoke('fixture:mutate').then(r => { document.getElementById('ipc-out').textContent = 'ipc-' + r.ipcCallCount; })">Run IPC Call</button>
      <button data-testid="open-renderer-dialog" onclick="window.__openRendererDialog()">Open Renderer Dialog</button>
      <div id="modal-host"></div>
      <p id="status">idle</p>
      <p id="ipc-out">no-ipc</p>
    </main>
    <script>
      window.__openPopupWindow = function() {
        window.open('/popup', '_blank', 'width=420,height=300');
      };
      window.__openRendererDialog = function() {
        const host = document.getElementById('modal-host');
        if (document.getElementById('renderer-dlg')) return;
        const dlg = document.createElement('dialog');
        dlg.id = 'renderer-dlg';
        const p = document.createElement('p');
        p.textContent = 'Renderer Modal Content';
        const btn = document.createElement('button');
        btn.setAttribute('data-testid', 'close-renderer-dialog');
        btn.textContent = 'Confirm Info';
        btn.onclick = function() {
          dlg.close();
          dlg.remove();
          document.getElementById('status').textContent = 'dialog-ok';
        };
        dlg.appendChild(p);
        dlg.appendChild(btn);
        host.appendChild(dlg);
        dlg.showModal();
      };
    </script>
  </body>
</html>`,
    disconnect: `<!doctype html>
<html>
  <head><title>Electron Disconnect Fixture</title></head>
  <body>
    <button data-testid="disconnect-btn" onclick="window.close()">Disconnect Window</button>
  </body>
</html>`,
  };

  if (process.env.DP_ELECTRON_NATIVE_DIALOG === '1') {
    void dialog.showMessageBox(mainWindow, { message: 'Native OS Dialog' });
  }

  const popupHtml = `<!doctype html>
<html>
  <head><title>Electron Popup</title></head>
  <body>
    <button data-testid="popup-btn" onclick="this.textContent='popup-ok'">Popup Action</button>
  </body>
</html>`;

  const html = pages[route] || pages.main;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.url === '/popup' ? popupHtml : html);
  });
  app.on('will-quit', () => server.close());
  server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    void mainWindow.loadURL(`http://127.0.0.1:${addr.port}/`);
  });
});
