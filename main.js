const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, execFileSync } = require('child_process');
const http = require('http');
const os = require('os');

const SCRIPTS = path.join(__dirname, 'scripts');
const WA_EXE = path.join(SCRIPTS, 'WinActivate.exe');
const TA_EXE = path.join(SCRIPTS, 'TabActivate.exe');

let win = null;
let tray = null;
const PIN_FILE = path.join(app.getPath('userData'), 'pinned.json');
const DBG_FILE = path.join(app.getPath('userData'), 'debug.log');
function dbg(msg) { try { fs.appendFileSync(DBG_FILE, new Date().toISOString() + ' ' + msg + '\n'); } catch {} }

function loadPinned() {
  try { return JSON.parse(fs.readFileSync(PIN_FILE, 'utf-8')); } catch { return []; }
}

function savePinned(data) {
  fs.writeFileSync(PIN_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function runPSScript(script, args) {
  const scriptPath = path.join(__dirname, 'scripts', script);
  const argStr = args.length ? ' ' + args.map(a => "'" + a.replace(/'/g, "''") + "'").join(' ') : '';
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
       '-Command', `& '${scriptPath}'${argStr}`],
      { timeout: 20000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const msg = 'PowerShell ' + (stderr ? stderr.trim().slice(0, 300) : err.message);
          return reject(new Error(msg));
        }
        const filePath = stdout.trim();
        if (!fs.existsSync(filePath)) return reject(new Error('PS output file not found: ' + filePath));
        let data = fs.readFileSync(filePath, 'utf-8');
        if (data.charCodeAt(0) === 0xFEFF) data = data.slice(1);
        try { fs.unlinkSync(filePath); } catch {}
        resolve(data);
      }
    );
  });
}

const cdpUrlCache = {};
let lastWinData = null;
let getWindowsBusy = false;

ipcMain.handle('get-windows', async () => {
  if (getWindowsBusy) return lastWinData || { windows: [], screen: { width: 1920, height: 1080 }, active_hwnd: 0 };
  getWindowsBusy = true;
  try {
    // Write CDP cache to shared temp path (script reads same path, zero args = no cmdline bug)
    const cdpFile = path.join(os.tmpdir(), 'wp-cdpcache.json');
    fs.writeFileSync(cdpFile, JSON.stringify(cdpUrlCache), 'utf-8');
    const json = await runPSScript('get-all.ps1', []);
    const data = JSON.parse(json);
    dbg('get-windows: screen=' + JSON.stringify(data.screen) + ' windows=' + (data.windows||[]).length);
    const pinned = loadPinned();
    const pinnedSet = new Set(pinned.map(p => p.hwnd));
    for (const w of data.windows || []) w.is_pinned = pinnedSet.has(w.hwnd);
    if (data.cdpCache) {
      // Prune stale entries (keep only HWNDs still in current window list)
      const currentHwnds = new Set((data.windows || []).map(w => w.hwnd));
      for (const h of Object.keys(cdpUrlCache)) {
        if (!currentHwnds.has(Number(h))) delete cdpUrlCache[h];
      }
      Object.assign(cdpUrlCache, data.cdpCache);
    }
    lastWinData = data;
    return data;
  } finally {
    getWindowsBusy = false;
  }
});

ipcMain.handle('activate-window', async (_, hwnd, processPath) => {
  dbg('activate-window hwnd=' + hwnd + ' processPath=' + (processPath || ''));
  let visible = false;
  try {
    execFileSync(WA_EXE, ['iv', String(hwnd)], { timeout: 3000, windowsHide: true });
    visible = true;
    dbg('  iv: visible=true');
  } catch { dbg('  iv: visible=false'); }
  if (visible) {
    try { execFileSync(WA_EXE, ['aw', String(hwnd)], { timeout: 5000, windowsHide: true }); dbg('  aw OK'); } catch (e) { dbg('  aw FAILED: ' + (e.message||e)); }
    return { ok: true, action: 'aw' };
  }
  let pp = processPath;
  if (!pp) {
    try {
      const r = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive',
        '-Command', `(Get-Process | Where-Object { [int]$_.MainWindowHandle -eq ${hwnd} } | Select-Object -First 1).Path`
      ], { timeout: 3000, windowsHide: true });
      pp = r.toString().trim();
      dbg('  got processPath from Get-Process: ' + pp);
    } catch { dbg('  Get-Process failed to find path'); }
  }
  if (!pp) {
    dbg('  no process path found');
    return { ok: false, reason: 'no process path found for hwnd=' + hwnd };
  }
  try { execFile(pp, [], { windowsHide: true, detached: true }, () => {}); dbg('  launched: ' + pp); } catch (e) {
    dbg('  launch failed: ' + e.message);
    return { ok: false, reason: 'launch failed: ' + e.message };
  }
  return { ok: true, action: 'launch', path: pp };
});

ipcMain.handle('activate-tab', async (_, hwnd, tabIndex) => {
  // Strategy 1: CDP for Chromium browsers with remote debugging
  if (cdpUrlCache[hwnd]) {
    const fetchJson = (url, timeoutMs = 2000) => new Promise((resolve, reject) => {
      const req = http.get(url, res => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => resolve(d));
      });
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('CDP timeout')); });
    });
    try {
      const body = await fetchJson(`${cdpUrlCache[hwnd]}/json`);
      const cdpTabs = JSON.parse(body);
      let pageIdx = 0;
      for (const t of cdpTabs) {
        if (t.type !== 'page') continue;
        if (pageIdx === tabIndex) {
          await fetchJson(`${cdpUrlCache[hwnd]}/json/activate/${t.id}`);
          // Bring window to front (async, don't block)
          execFile(WA_EXE, ['aw', String(hwnd)], { timeout: 5000, windowsHide: true }, () => {});
          return true;
        }
        pageIdx++;
      }
    } catch {}
  }
  // Strategy 2: TabActivate.exe (UIA, works for Firefox)
  try {
    await new Promise((resolve, reject) => {
      execFile(TA_EXE, [String(hwnd), String(tabIndex)], { timeout: 5000, windowsHide: true }, err => {
        if (err) reject(err); else resolve();
      });
    });
    return true;
  } catch { return false; }
});

let lastStats = null;
let lastStatsTime = 0;

ipcMain.handle('get-system-stats', async () => {
  if (lastStats && Date.now() - lastStatsTime < 3000) return lastStats;
  try {
    const json = await runPSScript('get-system-stats.ps1', []);
    lastStats = JSON.parse(json);
    lastStatsTime = Date.now();
    return lastStats;
  } catch { return { cpu: 0, memory: 0 }; }
});

ipcMain.handle('minimize-self', () => {
  if (win) { win.minimize(); }
  return true;
});

ipcMain.handle('get-icon', async (_, exePath) => {
  if (!exePath || !fs.existsSync(exePath)) return null;
  try {
    const img = await app.getFileIcon(exePath, { size: 'small' });
    return img.isEmpty() ? null : img.resize({ width: 32, height: 32 }).toDataURL();
  } catch { return null; }
});

ipcMain.handle('move-window', async (_, layout, name) => {
  const results = [];
  dbg('move-window [' + (name || '?') + '] ' + layout.length + ' items');

  function getMonInfo(hwnd) {
    try {
      const out = execFileSync(WA_EXE, ['mm', String(hwnd)], { timeout: 3000, windowsHide: true });
      const p = out.toString().trim().split(' ').map(Number);
      return { work: { x: p[0], y: p[1], w: p[2], h: p[3] }, mon: { x: p[4], y: p[5], w: p[6], h: p[7] } };
    } catch { return null; }
  }

  // Phase 1: build items from frontend layout
  const items = layout.map(item => {
    const r = item.rect || {};
    return {
      hwnd: item.hwnd,
      x: item.x !== undefined ? item.x : (r.left || 0),
      y: item.y !== undefined ? item.y : (r.top || 0),
      w: item.width !== undefined ? item.width : (r.width || 800),
      h: item.height !== undefined ? item.height : (r.height || 600),
    };
  });

  // Remap layout from primary-screen coordinates to the first window's monitor work area.
  // This preserves exact ratios (50/50, 66/33, etc.) on any monitor.
  const screenW = (lastWinData && lastWinData.screen) ? lastWinData.screen.width : 2560;
  const screenH = (lastWinData && lastWinData.screen) ? lastWinData.screen.height : 1600;
  const refMon = getMonInfo(items[0].hwnd);
  if (refMon) {
    for (const it of items) {
      it.x = Math.floor(refMon.work.x + (it.x / screenW) * refMon.work.w);
      it.y = Math.floor(refMon.work.y + (it.y / screenH) * refMon.work.h);
      it.w = Math.max(200, Math.floor((it.w / screenW) * refMon.work.w));
      it.h = Math.max(200, Math.floor((it.h / screenH) * refMon.work.h));
    }
    dbg('  remap: work=' + JSON.stringify(refMon.work) + ' src=' + screenW + 'x' + screenH);
  }

  // Phase 2-3: sequential deploy, adjusting positions for hard-coded min widths.
  // If a window resists shrinking (e.g. Bilibili minW), push subsequent windows
  // right and compress their widths to stay within the original screen span.
  items.sort((a, b) => a.x - b.x);
  let cx = Math.min(...items.map(it => it.x));
  const rightEdge = Math.max(...items.map(it => it.x + it.w));
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    it.x = Math.floor(cx);
    if (cx + it.w > rightEdge) {
      it.w = Math.max(200, rightEdge - cx);
    }
    dbg('  mv hwnd=' + it.hwnd + ' x=' + it.x + ' y=' + it.y + ' w=' + it.w + ' h=' + it.h);
    try {
      const out = execFileSync(WA_EXE, ['mv', String(it.hwnd), String(it.x), String(it.y), String(Math.floor(it.w)), String(Math.floor(it.h))], { timeout: 8000, windowsHide: true });
      const p = out.toString().trim().split(' ').map(Number);
      if (p.length >= 4) {
        const actualRight = p[0] + p[2];
        dbg('    actual right=' + actualRight + ' (target=' + (it.x + it.w) + ')');
        cx = actualRight + 4;
      } else {
        cx = it.x + it.w + 4;
      }
    } catch (e) {
      dbg('  mv FAILED: ' + (e.stderr ? e.stderr.toString().trim() : e.message));
      cx = it.x + it.w + 4;
    }
    results.push({ hwnd: it.hwnd, success: true });
  }
  return results;
});

ipcMain.handle('get-pinned', async () => {
  const pinned = loadPinned();
  let winMap = {};
  if (lastWinData && lastWinData.windows) {
    for (const w of lastWinData.windows) winMap[w.hwnd] = w;
  }
  const pathCache = {};
  return pinned.map(p => {
    const info = winMap[p.hwnd];
    let pp = info ? info.process_path : (p.process_path || '');
    if (!pp && p.process_name && !pathCache[p.process_name]) {
      // Resolve exe path for closed pinned apps (so icon still shows)
      try {
        const r = execFileSync('where.exe', [p.process_name + '.exe'], { timeout: 3000, windowsHide: true });
        pp = r.toString().trim().split('\r\n')[0].trim();
      } catch {}
      if (!pp) {
        // Try App Paths registry (where most apps register their install path)
        try {
          const r = execFileSync('powershell.exe', [
            '-NoProfile', '-NonInteractive',
            '-Command', `(Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\${p.process_name}.exe" -Name '(default)' -ErrorAction SilentlyContinue).'(default)'`
          ], { timeout: 3000, windowsHide: true });
          pp = r.toString().trim();
        } catch {}
      }
      if (!pp) {
        // Last resort: Get-Command searches PATH + App Paths
        try {
          const r = execFileSync('powershell.exe', [
            '-NoProfile', '-NonInteractive',
            '-Command', `(Get-Command ${p.process_name}.exe -ErrorAction SilentlyContinue).Source`
          ], { timeout: 3000, windowsHide: true });
          pp = r.toString().trim();
        } catch {}
      }
      pathCache[p.process_name] = pp || true;
    } else if (!pp && pathCache[p.process_name] && pathCache[p.process_name] !== true) {
      pp = pathCache[p.process_name];
    }
    return {
      hwnd: p.hwnd,
      title: info ? info.title : p.title,
      process_name: info ? info.process_name : p.process_name,
      process_path: pp,
      type: info ? info.type : 'app',
      rect: info ? info.rect : null,
      is_open: !!info,
      is_active: info ? info.is_active : false,
    };
  });
});

ipcMain.handle('pin-window', async (_, data) => {
  const pinned = loadPinned();
  if (!pinned.some(p => p.hwnd === data.hwnd)) {
    pinned.push({ hwnd: data.hwnd, title: data.title, process_name: data.process_name, process_path: data.process_path || '' });
    savePinned(pinned);
  }
  return true;
});

ipcMain.handle('unpin-window', async (_, hwnd) => {
  savePinned(loadPinned().filter(p => p.hwnd !== hwnd));
  return true;
});

function makeTrayIcon() {
  const s = 16;
  const buf = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4;
      if (x < 1 || x >= s-1 || y < 1 || y >= s-1) {
        buf[i]=0x00; buf[i+1]=0xf0; buf[i+2]=0xff; buf[i+3]=180;
      } else {
        const cx=Math.floor((x-1)/3.5), cy=Math.floor((y-1)/3.5);
        if ((cx+cy)%2===0) { buf[i]=0x00; buf[i+1]=0xf0; buf[i+2]=0xff; buf[i+3]=160; }
        else { buf[i]=0x00; buf[i+1]=0x10; buf[i+2]=0x20; buf[i+3]=160; }
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: s, height: s });
}

function setupTray() {
  tray = new Tray(makeTrayIcon());
  tray.setToolTip('WindowPilot');
  const ctxMenu = Menu.buildFromTemplate([
    { label: 'Show WindowPilot', click: () => { if (win) { win.show(); win.focus(); } } },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(ctxMenu);
  tray.on('double-click', () => { if (win) { win.show(); win.focus(); } });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 750,
    minWidth: 800, minHeight: 500,
    backgroundColor: '#0a0e17',
    title: 'WindowPilot',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'frontend', 'index.html'));
  win.on('close', e => {
    if (!app.isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

// Pre-compile helper .exe/.dll synchronously before window opens
try {
  const out = execFileSync('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
     '-Command', `& '${path.join(__dirname, 'scripts', 'compile-winapi.ps1').replace(/'/g, "''")}'`],
    { timeout: 30000, windowsHide: true });
  dbg('compile output: ' + out.toString().trim());
} catch (e) {
  dbg('compile FAILED: ' + e.message);
}
dbg('WA_EXE exists=' + fs.existsSync(WA_EXE) + ' size=' + (fs.existsSync(WA_EXE) ? fs.statSync(WA_EXE).size : 0));
dbg('TA_EXE exists=' + fs.existsSync(TA_EXE));
dbg('DBG_FILE=' + DBG_FILE);

app.whenReady().then(() => { setupTray(); createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { app.isQuitting = true; });
app.on('activate', () => { if (win) win.show(); });
