const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const main = source('main.js');
const preload = source('preload.js');
const renderer = source('renderer.js');
const desktopTools = source('desktop-tools.js');
const plans = source('plans.html');
const packageJson = JSON.parse(source('package.json'));

test('Electron renderer runs with context isolation and without Node integration', () => {
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /preload:\s*path\.join\(__dirname,\s*'preload\.js'\)/);
});

test('desktop sign-in uses a random one-time state and expires the local callback', () => {
  assert.match(main, /randomBytes\(32\)\.toString\('hex'\)/);
  assert.match(main, /timingSafeEqual\(receivedState,\s*expectedState\)/);
  assert.match(main, /desktopAuthTimeout\s*=\s*setTimeout\(closeDesktopAuthServer,\s*10\s*\*\s*60\s*\*\s*1000\)/);
  assert.match(main, /function closeDesktopAuthServer\(\)/);
});

test('desktop sign-in callback binds only to loopback and the official site origin', () => {
  assert.match(main, /DESKTOP_AUTH_ORIGIN\s*=\s*'https:\/\/nova-neural\.github\.io'/);
  assert.match(main, /server\.listen\(0,\s*'127\.0\.0\.1'/);
  assert.match(main, /req\.url\s*!==\s*'\/callback'/);
});

test('desktop sign-in rejects wrong methods, origins, states, and malformed sessions', () => {
  assert.match(main, /req\.method\s*!==\s*'POST'/);
  assert.match(main, /origin\s*!==\s*DESKTOP_AUTH_ORIGIN/);
  assert.match(main, /Invalid state/);
  assert.match(main, /Invalid session/);
  assert.match(main, /accessToken\.length\s*<\s*20/);
  assert.match(main, /refreshToken\.length\s*>\s*6000/);
});

test('browser handoff validates a loopback callback and sends session tokens by POST', () => {
  const start = renderer.indexOf('function maybeHandoffDesktopAuth');
  const end = renderer.indexOf('window.nova?.onAuthCallback', start);
  assert.ok(start >= 0 && end > start, 'auth handoff function should exist');
  const block = renderer.slice(start, end);
  assert.match(block, /callback\.protocol\s*!==\s*'http:'/);
  assert.match(block, /callback\.hostname\s*!==\s*'127\.0\.0\.1'/);
  assert.match(block, /callback\.pathname\s*!==\s*'\/callback'/);
  assert.match(block, /method:\s*'POST'/);
  assert.match(block, /credentials:\s*'omit'/);
  assert.match(block, /access_token:\s*session\.access_token/);
  assert.match(block, /refresh_token:\s*session\.refresh_token/);
  assert.doesNotMatch(block, /searchParams\.set\(['"](?:access_token|refresh_token)['"]/);
});

test('preload exposes only named auth bridge methods and supports listener cleanup', () => {
  assert.match(preload, /contextBridge\.exposeInMainWorld\('nova'/);
  assert.match(preload, /openAuthPortal:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('auth:open-portal'\)/);
  assert.match(preload, /onAuthCallback:\s*callback\s*=>/);
  assert.match(preload, /removeListener\('nova:auth-callback',\s*listener\)/);
  assert.doesNotMatch(preload, /exposeInMainWorld\(['"]ipcRenderer['"]/);
});

test('AI project blocks are validated before they are offered for ZIP export', () => {
  const start = renderer.indexOf('function extractNovaDesktopActions');
  const end = renderer.indexOf('\nfunction addMessage', start);
  assert.ok(start >= 0 && end > start, 'desktop action parser should exist');
  const block = renderer.slice(start, end);
  assert.match(block, /candidate\.files\.length\s*<=\s*50/);
  assert.match(block, /total\s*<=\s*10\s*\*\s*1024\s*\*\s*1024/);
  assert.match(block, /part\s*===\s*'\.\.'/);
  assert.match(block, /nova-project/);
  assert.match(block, /nova-command/);
});

test('ZIP export uses a native save dialog and handles cancellation', () => {
  assert.match(preload, /saveProjectArchive:\s*bundle\s*=>\s*ipcRenderer\.invoke\('project:export-zip',\s*bundle\)/);
  const start = main.indexOf("ipcMain.handle('project:export-zip'");
  const end = main.indexOf("ipcMain.handle('computer:run-command'", start);
  assert.ok(start >= 0 && end > start, 'project export handler should exist');
  const block = main.slice(start, end);
  assert.match(block, /buildProjectZip\(bundle\)/);
  assert.match(block, /dialog\.showSaveDialog/);
  assert.match(block, /result\.canceled/);
  assert.match(block, /fs\.writeFileSync\(result\.filePath,\s*archive\.buffer\)/);
});

test('computer commands require an open project and explicit native confirmation before launch', () => {
  assert.match(preload, /runApprovedCommand:\s*command\s*=>\s*ipcRenderer\.invoke\('computer:run-command',\s*command\)/);
  const start = main.indexOf("ipcMain.handle('computer:run-command'");
  assert.ok(start >= 0, 'computer command handler should exist');
  const block = main.slice(start);
  const confirmAt = block.indexOf('dialog.showMessageBox');
  const spawnAt = block.indexOf('spawn(');
  assert.ok(confirmAt >= 0 && spawnAt > confirmAt, 'native confirmation must happen before spawning');
  assert.match(block, /confirmation\.response\s*!==\s*1/);
  assert.match(block, /return\s*\{\s*cancelled:\s*true\s*\}/);
  assert.match(block, /Просмотри её перед подтверждением/);
});

test('computer command output and runtime are bounded', () => {
  const start = main.indexOf("ipcMain.handle('computer:run-command'");
  const block = main.slice(start);
  assert.match(block, /90000/);
  assert.match(block, /maxOutputBytes\s*=\s*120000/);
  assert.match(block, /timedOut\s*=\s*true/);
  assert.match(block, /truncated\s*=\s*true/);
});

test('computer command prompt discourages destructive and elevated operations', () => {
  const start = main.indexOf("ipcMain.handle('computer:run-command'");
  const block = main.slice(start);
  assert.match(block, /remove-item/);
  assert.match(block, /rm\\s\+-rf/);
  assert.match(block, /sudo/);
  assert.match(block, /git\\s\+reset\\s\+--hard/);
  assert.match(block, /runas/);
});

test('tariff buttons lead to the official website and do not claim payment is active', () => {
  assert.match(renderer, /https:\/\/nova-neural\.github\.io\/plans\.html/);
  assert.match(plans, /Оплата пока не подключена/);
  assert.match(plans, /сейчас списаний и приёма платежей через MAVYREN AI нет/i);
});

test('ZIP builder blocks common credential files and private-key extensions', () => {
  assert.match(desktopTools, /function isSensitiveProjectPath/);
  assert.match(desktopTools, /id_ed25519/);
  assert.match(desktopTools, /credentials\.json/);
  assert.match(desktopTools, /\\\.\(\?:pem\|key\|p12/);
  assert.match(desktopTools, /basename\s*===\s*'\.env'/);
});

test('project file resolver rejects paths that leave the selected project folder', () => {
  assert.match(main, /function resolveProjectPath/);
  assert.match(main, /path\.relative\(root,\s*target\)/);
  assert.match(main, /Путь выходит за пределы проекта/);
  assert.match(main, /Символическая ссылка за пределами проекта/);
});

test('installer includes the project tools and tariff page', () => {
  assert.ok(packageJson.build.files.includes('desktop-tools.js'));
  assert.ok(packageJson.build.files.includes('plans.html'));
  assert.match(packageJson.build.artifactName, /^MAVYREN-AI-Setup\.\$\{ext\}$/);
});
