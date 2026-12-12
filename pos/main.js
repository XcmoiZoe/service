// Desktop (.exe) shell for Stackclever POS. Works fully offline; data is a JSON file on this PC.
const { app, BrowserWindow, ipcMain, shell, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const dataDir = () => app.getPath('userData');
const dataFile = () => path.join(dataDir(), 'pos-data.json');

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f1f5f9',
    icon: path.join(__dirname, 'build', 'icon.png'),
    title: 'Stackclever POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));

  // Links (e.g. Messenger support) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); }
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

/* ---------- data ---------- */
ipcMain.on('db:load', (e) => {
  try { e.returnValue = fs.readFileSync(dataFile(), 'utf8'); }
  catch (err) {
    // Fall back to the last good copy if the main file is missing or damaged.
    try { e.returnValue = fs.readFileSync(dataFile() + '.bak', 'utf8'); } catch (err2) { e.returnValue = null; }
  }
});

let lastBackupDay = '';
ipcMain.handle('db:save', (e, json) => {
  if (typeof json !== 'string') return false;
  fs.mkdirSync(dataDir(), { recursive: true });
  const file = dataFile();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, json, 'utf8');
  fs.renameSync(tmp, file); // atomic: never leaves a half-written file

  // Keep one automatic daily copy as a safety net.
  const day = new Date().toISOString().slice(0, 10);
  if (day !== lastBackupDay) {
    lastBackupDay = day;
    try { fs.copyFileSync(file, file + '.bak'); } catch (err) { /* ignore */ }
  }
  return true;
});

/* ---------- PDF receipts / reports ---------- */
ipcMain.handle('pdf:save', async (e, name) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const safe = String(name || 'receipt.pdf').replace(/[^\w.\-]+/g, '-');
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    defaultPath: path.join(app.getPath('documents'), safe),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return false;
  const pdf = await e.sender.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } });
  fs.writeFileSync(filePath, pdf);
  return true;
});

ipcMain.handle('open:external', (e, url) => {
  if (/^https:\/\//.test(String(url))) shell.openExternal(url);
});
