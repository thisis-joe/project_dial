const { app, BrowserWindow, ipcMain, nativeTheme, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readSource, normalizeSourceConfig } = require('./sources.cjs');

const entry = path.join(__dirname, '../renderer/index.html');
const entryUrl = pathToFileURL(entry).href;
const dataOverride = process.env.PROJECT_DIAL_USER_DATA;
app.setName('Project Dial');
if (dataOverride && !app.isPackaged) app.setPath('userData', path.resolve(dataOverride));

let window;
let writeQueue = Promise.resolve();
let fullscreenQueue = Promise.resolve();
const peekFullscreen = new WeakSet();
let quitting = false;

function stateFile() {
  return path.join(app.getPath('userData'), 'dashboard.json');
}

function onRenderer(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== entryUrl) {
      throw new Error('이 작업을 요청할 수 없는 화면입니다.');
    }
    return listener(...args);
  });
}

async function loadState() {
  try {
    const state = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    if (!validState(state)) throw new Error('지원하지 않는 설정 형식입니다.');
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('저장된 설정을 열 수 없습니다. 설정 파일을 확인해 주세요.');
  }
}

function validState(state) {
  return state?.version === 1 && Array.isArray(state.repos);
}

function saveState(state) {
  if (!validState(state)) {
    throw new Error('설정 형식을 확인해 주세요.');
  }
  const data = JSON.stringify(state);
  const write = writeQueue.catch(() => {}).then(async () => {
    const file = stateFile();
    const temporary = file + '.tmp';
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(temporary, data, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporary, file);
  });
  writeQueue = write;
  return write;
}

function setFullscreen(enabled) {
  const current = window;
  const transition = fullscreenQueue.catch(() => {}).then(async () => {
    if (!current || current.isDestroyed()) return false;
    if (typeof enabled !== 'boolean') return current.isFullScreen();
    if (enabled === true) {
      if (!current.isFullScreen()) {
        peekFullscreen.add(current);
        await toggleWindowFullscreen(current, true);
      }
    } else if (peekFullscreen.has(current)) {
      await toggleWindowFullscreen(current, false);
      peekFullscreen.delete(current);
    }
    return !current.isDestroyed() && current.isFullScreen();
  });
  fullscreenQueue = transition;
  return transition;
}

function toggleWindowFullscreen(current, target) {
  if (current.isFullScreen() === target) return Promise.resolve(target);
  return new Promise((resolve) => {
    const name = target ? 'enter-full-screen' : 'leave-full-screen';
    const timeout = setTimeout(done, 2000);
    current.once(name, done);
    current.setFullScreen(target);
    function done() {
      clearTimeout(timeout);
      current.removeListener(name, done);
      resolve(!current.isDestroyed() && current.isFullScreen());
    }
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120,
    height: 800,
    minWidth: 320,
    minHeight: 460,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161e1a' : '#f1f4ef',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => { window = undefined; });
  window.loadFile(entry);
}

if (!app.requestSingleInstanceLock()) {
  app.exit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    if (window) window.focus();
    else if (app.isReady()) createWindow();
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    onRenderer('dial:load', loadState);
    onRenderer('dial:save', saveState);
    onRenderer('dial:read-source', async (kind, config, range) => {
      let canonical;
      try {
        canonical = normalizeSourceConfig(kind, config);
        return { config: canonical, data: await readSource(kind, canonical, range) };
      } catch (error) {
        return { config: canonical, error: error.message };
      }
    });
    onRenderer('dial:full-screen', setFullscreen);
    onRenderer('dial:open-source', async (value) => {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('HTTP 또는 HTTPS 원본 주소만 열 수 있습니다.');
      }
      await shell.openExternal(url.href);
    });
    createWindow();
    app.on('activate', () => {
      if (!window) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    writeQueue.catch(() => {}).finally(() => {
      quitting = true;
      app.quit();
    });
  });
}
