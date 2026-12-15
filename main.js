const { app, BrowserWindow, ipcMain, dialog, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const { randomUUID, randomBytes, timingSafeEqual } = require('crypto');
const { buildProjectZip } = require('./desktop-tools');

let projectRoot = null;
const terminalSessions = new Map();
const IGNORED_DIRS = new Set(['.git','node_modules','.next','dist','build','.venv','venv','coverage','release']);
const TEXT_EXTENSIONS = new Set(['.txt','.md','.json','.js','.cjs','.mjs','.ts','.tsx','.jsx','.html','.css','.scss','.xml','.yaml','.yml','.toml','.ini','.env.example','.sql','.py','.gd','.bat','.cmd','.ps1','.sh','.log','.csv','.svg','.vue','.svelte','.go','.rs','.java','.kt','.cs','.php','.rb','.swift']);

function requireProjectRoot() {
  if (!projectRoot) throw new Error('Сначала открой папку проекта.');
  return projectRoot;
}
function resolveProjectPath(relativePath, mustExist = false) {
  const root = requireProjectRoot();
  if (typeof relativePath !== 'string' || !relativePath.trim() || path.isAbsolute(relativePath)) throw new Error('Недопустимый путь к файлу.');
  const target = path.resolve(root, relativePath);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Путь выходит за пределы проекта.');
  if (mustExist) {
    const real = fs.realpathSync(target);
    const realRel = path.relative(root, real);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw new Error('Символическая ссылка за пределами проекта запрещена.');
    return real;
  }
  return target;
}
function listProjectFiles() {
  const root = requireProjectRoot();
  const result = [];
  function walk(dir, prefix = '') {
    if (result.length >= 800) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.') && entry.name !== '.github') continue;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        result.push({ path: prefix ? prefix + '/' + entry.name : entry.name, type: 'directory' });
        walk(path.join(dir, entry.name), prefix ? prefix + '/' + entry.name : entry.name);
      } else if (entry.isFile()) {
        const rel = prefix ? prefix + '/' + entry.name : entry.name;
        const full = path.join(dir, entry.name);
        const stat = fs.statSync(full);
        result.push({ path: rel, type: 'file', size: stat.size, supported: TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) });
      }
      if (result.length >= 800) break;
    }
  }
  walk(root);
  return result;
}


let win;

let desktopAuthServer = null;
let desktopAuthState = null;
let desktopAuthTimeout = null;
const DESKTOP_AUTH_ORIGIN = 'https://nova-neural.github.io';

function closeDesktopAuthServer() {
  if (desktopAuthTimeout) clearTimeout(desktopAuthTimeout);
  desktopAuthTimeout = null;
  desktopAuthState = null;
  if (desktopAuthServer) {
    const server = desktopAuthServer;
    desktopAuthServer = null;
    server.close();
  }
}

function setDesktopAuthCors(res) {
  res.setHeader('Access-Control-Allow-Origin', DESKTOP_AUTH_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Vary', 'Origin');
}

async function startDesktopAuthPortal() {
  closeDesktopAuthServer();
  const state = randomBytes(32).toString('hex');
  desktopAuthState = state;
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      if (origin !== DESKTOP_AUTH_ORIGIN) {
        res.writeHead(403, { 'Cache-Control': 'no-store' });
        return res.end();
      }
      setDesktopAuthCors(res);
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.method !== 'POST' || req.url !== '/callback' || origin !== DESKTOP_AUTH_ORIGIN) {
      res.writeHead(403, { 'Cache-Control': 'no-store' });
      return res.end('Forbidden');
    }
    let body = '';
    let tooLarge = false;
    req.on('data', chunk => {
      body += chunk.toString('utf8');
      if (body.length > 16000 && !tooLarge) {
        tooLarge = true;
        res.writeHead(413, { 'Cache-Control': 'no-store' });
        res.end('Payload too large');
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge || res.writableEnded) return;
      let payload;
      try { payload = JSON.parse(body); }
      catch {
        res.writeHead(400, { 'Cache-Control': 'no-store' });
        return res.end('Invalid JSON');
      }
      const receivedState = Buffer.from(String(payload?.state || ''));
      const expectedState = Buffer.from(String(desktopAuthState || ''));
      if (!expectedState.length || receivedState.length !== expectedState.length || !timingSafeEqual(receivedState, expectedState)) {
        res.writeHead(403, { 'Cache-Control': 'no-store' });
        return res.end('Invalid state');
      }
      const accessToken = payload?.access_token;
      const refreshToken = payload?.refresh_token;
      if (typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 6000 ||
          typeof refreshToken !== 'string' || refreshToken.length < 20 || refreshToken.length > 6000) {
        res.writeHead(400, { 'Cache-Control': 'no-store' });
        return res.end('Invalid session');
      }
      setDesktopAuthCors(res);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
      const sessionPayload = { access_token: accessToken, refresh_token: refreshToken };
      closeDesktopAuthServer();
      if (win && !win.isDestroyed()) {
        const send = () => {
          if (win && !win.isDestroyed()) win.webContents.send('nova:auth-callback', sessionPayload);
        };
        if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
        else send();
      }
    });
  });
  desktopAuthServer = server;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    closeDesktopAuthServer();
    throw new Error('Не удалось создать защищённый канал входа.');
  }
  desktopAuthTimeout = setTimeout(closeDesktopAuthServer, 10 * 60 * 1000);
  const callback = 'http://127.0.0.1:' + address.port + '/callback';
  const portal = new URL('/', DESKTOP_AUTH_ORIGIN);
  portal.searchParams.set('desktop_auth', '1');
  portal.searchParams.set('state', state);
  portal.searchParams.set('callback', callback);
  return portal.toString();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 650,
    backgroundColor: '#f6f9f7',
    title: 'MAVYREN AI',
    icon: path.join(__dirname, 'nova-icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile('index.html');
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

app.on('before-quit', () => {
  closeDesktopAuthServer();
  for (const session of terminalSessions.values()) session.child.kill();
  terminalSessions.clear();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Local developer workspace. All file paths are resolved inside the folder explicitly selected by the user.
ipcMain.handle('project:open', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths?.[0]) return null;
  projectRoot = fs.realpathSync(result.filePaths[0]);
  return { name: path.basename(projectRoot), path: projectRoot, files: listProjectFiles() };
});
ipcMain.handle('project:list', () => listProjectFiles());
ipcMain.handle('project:read', (_, relativePath) => {
  const target = resolveProjectPath(relativePath, true);
  if (!TEXT_EXTENSIONS.has(path.extname(target).toLowerCase())) throw new Error('Этот тип файла не поддерживается встроенным редактором.');
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('Файл превышает лимит редактора 2 МБ.');
  return { path: relativePath, content: fs.readFileSync(target, 'utf8'), size: stat.size };
});
ipcMain.handle('project:save', (_, { relativePath, content }) => {
  if (typeof content !== 'string' || content.length > 2_000_000) throw new Error('Текст файла слишком большой (максимум 2 МБ).');
  const target = resolveProjectPath(relativePath, false);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const realParent = fs.realpathSync(path.dirname(target));
  const root = requireProjectRoot();
  const rel = path.relative(root, realParent);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Нельзя сохранять файлы за пределами проекта.');
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Перезапись символической ссылки запрещена.');
  fs.writeFileSync(target, content, 'utf8');
  return { path: relativePath, size: Buffer.byteLength(content, 'utf8') };
});
ipcMain.handle('terminal:run', (_, command) => {
  const cwd = requireProjectRoot();
  if (typeof command !== 'string' || !command.trim() || command.length > 4000) throw new Error('Введи команду длиной до 4 000 символов.');
  const id = randomUUID();
  const shellPath = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash';
  const args = process.platform === 'win32'
    ? ['-NoLogo', '-NoProfile', '-Command', command]
    : ['-lc', command];
  const child = spawn(shellPath, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const session = { child, outputBytes: 0, queue: [], attached: false, exited: false };
  terminalSessions.set(id, session);
  const sendOrQueue = payload => {
    if (!win || win.isDestroyed()) return;
    if (session.attached) {
      win.webContents.send('nova:terminal-data', payload);
    } else {
      session.queue.push(payload);
    }
  };
  const emit = (stream, chunk) => {
    session.outputBytes += Buffer.byteLength(chunk);
    if (session.outputBytes <= 2 * 1024 * 1024) {
      sendOrQueue({ id, stream, data: String(chunk) });
    } else {
      child.kill();
    }
  };
  child.stdout.on('data', chunk => emit('stdout', chunk));
  child.stderr.on('data', chunk => emit('stderr', chunk));
  child.on('error', error => emit('stderr', error.message));
  child.on('close', (code, signal) => {
    session.exited = true;
    sendOrQueue({ id, stream: 'exit', code, signal });
    if (session.attached) terminalSessions.delete(id);
  });
  return { id };
});
ipcMain.handle('terminal:attach', (_, id) => {
  const session = terminalSessions.get(id);
  if (!session || session.attached) return false;
  session.attached = true;
  if (win && !win.isDestroyed()) {
    for (const payload of session.queue) win.webContents.send('nova:terminal-data', payload);
  }
  session.queue.length = 0;
  if (session.exited) terminalSessions.delete(id);
  return true;
});
ipcMain.handle('terminal:write', (_, { id, input }) => {
  const session = terminalSessions.get(id);
  if (!session || session.child.killed || typeof input !== 'string' || input.length > 4000) return false;
  return session.child.stdin.write(input);
});
ipcMain.handle('terminal:stop', (_, id) => {
  const session = terminalSessions.get(id);
  if (!session) return false;
  session.child.kill();
  return true;
});
ipcMain.handle('file:save-binary', async (_, { name, base64, mime }) => {
  if (typeof base64 !== 'string' || base64.length > 14_000_000) throw new Error('Файл слишком большой.');
  const allowed = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
  if (!allowed[mime]) throw new Error('Неподдерживаемый формат изображения.');
  const result = await dialog.showSaveDialog(win, {
    defaultPath: name || ('nova-image' + allowed[mime]),
    filters: [{ name: 'Image', extensions: [allowed[mime].slice(1)] }]
  });
  if (result.canceled || !result.filePath) return false;
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('Недопустимый размер изображения.');
  fs.writeFileSync(result.filePath, bytes);
  return true;
});

// The renderer never receives or stores the server-side model provider secret.
ipcMain.handle('clipboard:write', (_, value) => {
  clipboard.writeText(String(value ?? ''));
  return true;
});

ipcMain.handle('auth:open-portal', async () => {
  const portalUrl = await startDesktopAuthPortal();
  try {
    await shell.openExternal(portalUrl);
    return true;
  } catch (error) {
    closeDesktopAuthServer();
    throw error;
  }
});

ipcMain.handle('external:open', async (_, url) => {
  const parsed = new URL(String(url));
  if (parsed.protocol !== 'https:' || !['nova-neural.github.io', 'supabase.com', 'github.com'].includes(parsed.hostname)) {
    throw new Error('Недопустимый внешний адрес.');
  }
  await shell.openExternal(parsed.toString());
  return true;
});


ipcMain.handle('project:export-zip', async (_, bundle) => {
  const archive = buildProjectZip(bundle);
  const result = await dialog.showSaveDialog(win, {
    defaultPath: archive.filename,
    filters: [{ name: 'ZIP archive', extensions: ['zip'] }]
  });
  if (result.canceled || !result.filePath) return { saved: false };
  fs.writeFileSync(result.filePath, archive.buffer);
  shell.showItemInFolder(result.filePath);
  return { saved: true, path: result.filePath, files: archive.fileCount, bytes: archive.buffer.length };
});

ipcMain.handle('computer:run-command', async (_, rawCommand) => {
  const cwd = requireProjectRoot();
  if (typeof rawCommand !== 'string' || !rawCommand.trim() || rawCommand.length > 2000) {
    throw new Error('Команда пустая или превышает лимит 2 000 символов.');
  }
  const command = rawCommand.trim();
  const forbidden = /(?:\b(?:remove-item|del|erase|rmdir|format|diskpart|shutdown|restart-computer|stop-computer|reg\s+delete|set-executionpolicy|cipher\s+\/w)\b|\brm\s+-rf\b|\bsudo\b|\binvoke-expression\b|\biex\b|\bgit\s+clean\b|\bgit\s+reset\s+--hard\b|\bgit\s+push\s+--force\b|\bstart-process\b[^\n]*\-verb\s+runas)/i;
  if (forbidden.test(command)) {
    throw new Error('Эта команда заблокирована защитой MAVYREN как потенциально разрушительная или требующая повышения прав.');
  }
  const confirmation = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Подтверждение управления компьютером',
    message: 'MAVYREN AI запрашивает запуск команды.',
    detail: 'Рабочая папка:\n' + cwd + '\n\nКоманда:\n' + command + '\n\nКоманда будет запущена от имени твоего пользователя. Просмотри её перед подтверждением.',
    buttons: ['Отмена', 'Выполнить команду'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (confirmation.response !== 1) return { cancelled: true };
  return await new Promise(resolve => {
    const shellPath = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash';
    const args = process.platform === 'win32'
      ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
      : ['-lc', command];
    const child = spawn(shellPath, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;
    const maxOutputBytes = 120000;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 90000);
    const append = (target, chunk) => {
      const value = String(chunk);
      const remaining = maxOutputBytes - totalBytes;
      totalBytes += Buffer.byteLength(value);
      if (remaining > 0) {
        const clipped = value.slice(0, remaining);
        if (target === 'stdout') stdout += clipped;
        else stderr += clipped;
      }
      if (totalBytes > maxOutputBytes) {
        truncated = true;
        child.kill();
      }
    };
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, stdout, stderr, cwd, truncated, timedOut });
    };
    child.stdout.on('data', chunk => append('stdout', chunk));
    child.stderr.on('data', chunk => append('stderr', chunk));
    child.on('error', error => finish({ code: null, error: error.message }));
    child.on('close', (code, signal) => finish({ code, signal: signal || null }));
  });
});

ipcMain.handle('file:save', async (_, { name, content }) => {
  const result = await dialog.showSaveDialog(win, {
    defaultPath: name || 'nova-output.txt'
  });
  if (result.canceled || !result.filePath) return false;
  const fs = require('fs');
  fs.writeFileSync(result.filePath, String(content ?? ''), 'utf8');
  return true;
});
