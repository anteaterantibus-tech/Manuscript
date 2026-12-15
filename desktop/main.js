const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

const PORT = Number(process.env.MASHINKA_PORT) || 4123;
const HOST = '127.0.0.1';

// Локальные данные ПК-версии — в профиле приложения (не в папке программы)
const dataDir = path.join(app.getPath('userData'), 'data');
try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) {}
process.env.MASHINKA_DATA_DIR = dataDir;
process.env.MASHINKA_HOST = HOST;
process.env.MASHINKA_PORT = String(PORT);

let mainWindow = null;
let serverModule = null;

function startLocalServer() {
  if (serverModule) return;
  try {
    serverModule = require(path.join(__dirname, 'server.js'));
  } catch (e) {
    console.error('Не удалось запустить локальный сервер:', e);
  }
}

function waitForServer(timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tryPing = () => {
      const req = http.get({ host: HOST, port: PORT, path: '/api/health', timeout: 500 }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (Date.now() - t0 > timeoutMs) resolve(false);
        else setTimeout(tryPing, 80);
      });
      req.on('timeout', () => { req.destroy(); });
    };
    tryPing();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#120C09',
    title: 'Манускрипт',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => { mainWindow.show(); });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL('http://' + HOST + ':' + PORT + '/');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    startLocalServer();
    await waitForServer(2500);
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
