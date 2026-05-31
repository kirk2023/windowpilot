let state = {
  windows: [], screen: { width: 1920, height: 1080 },
  activeHwnd: 0, selected: new Set(), pinned: [],
};

const $ = id => document.getElementById(id);
const tabGrid = $('tabGrid');
const appGrid = $('appGrid');
const pinnedGrid = $('pinnedGrid');
const pinnedSection = $('pinnedSection');
const actionBar = $('actionBar');
const selectedCount = $('selectedCount');
const modalOverlay = $('modalOverlay');
const suggestionsContainer = $('suggestionsContainer');
const activeTitle = $('activeTitle');
const activeProcess = $('activeProcess');
const activeIcon = $('activeIcon');
const windowCount = $('windowCount');
const statusDot = $('statusDot');
const pinnedCount = $('pinnedCount');
const tabCount = $('tabCount');
const appCount = $('appCount');
const cpuBar = $('cpuBar');
const cpuValue = $('cpuValue');
const memBar = $('memBar');
const memValue = $('memValue');

const api = window.electronAPI;
let isRendering = false;

function showError(msg, detail) {
  appGrid.innerHTML = ''; tabGrid.innerHTML = ''; pinnedSection.style.display = 'none';
  const e = document.createElement('div');
  e.className = 'loading';
  e.style.cssText = 'color:var(--red);position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center';
  e.innerHTML = `<div style="font-size:20px;margin-bottom:8px">!</div><div>${esc(msg)}</div>${detail ? `<div style="font-size:9px;color:var(--text-dim);margin-top:5px">${esc(detail)}</div>` : ''}<div style="margin-top:12px"><button class="btn-secondary" onclick="location.reload()">RETRY</button></div>`;
  document.querySelector('.main').appendChild(e);
}

function esc(s) { return !s ? '' : String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function trunc(s, n) { return s && s.length > n ? s.substring(0, n) + '…' : s; }

async function getD() {
  const data = await api.getWindows();
  state.windows = data.windows || [];
  state.screen = data.screen || { width: 1920, height: 1080 };
  state.activeHwnd = data.active_hwnd || 0;
}

async function getP() {
  state.pinned = (await api.getPinned()) || [];
}

async function pw(hwnd, title, pn, pp) {
  await api.pinWindow({ hwnd, title, process_name: pn, process_path: pp || '' });
  await getP(); render();
}

async function upw(hwnd) {
  await api.unpinWindow(hwnd);
  await getP(); render();
}

async function activateWindow(hwnd, processPath) {
  let r;
  try { r = await api.activateWindow(hwnd, processPath || ''); } catch (e) { r = { ok: false, reason: e.message }; }
  if (!r.ok && r.reason) showToast(r.reason, 5000);
}

async function activateTab(hwnd, tabIndex) {
  await api.activateTab(hwnd, tabIndex);
}

let statsCache = { cpu: 0, memory: 0 };
async function refreshStats() {
  try {
    statsCache = await api.getSystemStats();
  } catch {}
}

function suggestLayouts(hwnds) {
  const sw=state.screen.width, sh=state.screen.height, ah=sh-40, m=4;
  const hw=Math.floor(sw/2)-m, tw=Math.floor(sw/3)-m, ttw=Math.floor(sw*2/3)-m, qw=Math.floor(sw/4)-m, hh=Math.floor(ah/2)-m;
  const layouts = {
    'Side by Side':[{left:m,top:m,width:hw,height:ah-m*2},{left:hw+m*2,top:m,width:hw,height:ah-m*2}],
    'Primary+Secondary':[{left:m,top:m,width:ttw,height:ah-m*2},{left:ttw+m*2,top:m,width:tw,height:ah-m*2}],
    'Stacked':[{left:m,top:m,width:sw-m*2,height:hh},{left:m,top:hh+m*2,width:sw-m*2,height:hh}],
    'Three Columns':[{left:m,top:m,width:tw,height:ah-m*2},{left:tw+m*2,top:m,width:tw,height:ah-m*2},{left:(tw+m*2)*2,top:m,width:tw,height:ah-m*2}],
    'Grid 2x2':[{left:m,top:m,width:hw,height:hh},{left:hw+m*2,top:m,width:hw,height:hh},{left:m,top:hh+m*2,width:hw,height:hh},{left:hw+m*2,top:hh+m*2,width:hw,height:hh}],
    'Primary+Right Stack':[{left:m,top:m,width:hw,height:ah-m*2},{left:hw+m*2,top:m,width:hw,height:hh},{left:hw+m*2,top:hh+m*2,width:hw,height:hh}],
    'Four Columns':[{left:m,top:m,width:qw,height:ah-m*2},{left:qw+m*2,top:m,width:qw,height:ah-m*2},{left:(qw+m*2)*2,top:m,width:qw,height:ah-m*2},{left:(qw+m*2)*3,top:m,width:qw,height:ah-m*2}],
    'Grid 3+1':[{left:m,top:m,width:tw,height:hh},{left:tw+m*2,top:m,width:tw,height:hh},{left:(tw+m*2)*2,top:m,width:tw,height:hh},{left:m,top:hh+m*2,width:sw-m*2,height:hh}],
    'Full Screen':[{left:m,top:m,width:sw-m*2,height:ah-m*2}],
  };
  return Object.entries(layouts).filter(([,p])=>p.length===hwnds.length).map(([name,pos])=>({name,windows:hwnds.map((h,i)=>{const info=state.windows.find(w=>w.hwnd===h);const r=pos[i]||pos[0];return{hwnd:h,title:info?info.title:'',process_name:info?info.process_name:'',x:r.left,y:r.top,width:r.width,height:r.height}})}));
}

function svgPreview(layoutName, count) {
  const layouts = {
    'Side by Side': [[0,0,50,100],[50,0,50,100]],
    'Primary+Secondary': [[0,0,66,100],[66,0,34,100]],
    'Stacked': [[0,0,100,50],[0,50,100,50]],
    'Three Columns': [[0,0,33,100],[33,0,33,100],[66,0,34,100]],
    'Grid 2x2': [[0,0,50,50],[50,0,50,50],[0,50,50,50],[50,50,50,50]],
    'Primary+Right Stack': [[0,0,50,100],[50,0,50,50],[50,50,50,50]],
    'Four Columns': [[0,0,25,100],[25,0,25,100],[50,0,25,100],[75,0,25,100]],
    'Grid 3+1': [[0,0,33,50],[33,0,33,50],[66,0,34,50],[0,50,100,50]],
    'Full Screen': [[0,0,100,100]],
  };
  const rects = layouts[layoutName] || [[0,0,100,100]];
  return `<svg viewBox="0 0 100 65" style="flex-shrink:0;border-radius:3px;background:var(--bg-primary)">${rects.map(r => `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="3" fill="rgba(0,240,255,0.12)" stroke="rgba(0,240,255,0.3)" stroke-width="1"/>`).join('')}<text x="50" y="35" text-anchor="middle" fill="rgba(0,240,255,0.5)" font-size="10" font-family="sans-serif">${count}</text></svg>`;
}

let selectedLayout = null;

function renderSuggestions(suggestions) {
  if (!suggestions.length) { suggestionsContainer.innerHTML = '<div class="loading">NO SUITABLE LAYOUT</div>'; return; }
  selectedLayout = suggestions.length > 0 ? suggestions[0] : null;
  suggestionsContainer.innerHTML = `<div class="suggestions-row">${suggestions.map((s, i) =>
    `<div class="layout-thumb${i === 0 ? ' selected' : ''}" data-idx="${i}">
      ${svgPreview(s.name, s.windows.length)}
      <div class="layout-thumb-name">${esc(s.name)}</div>
    </div>`
  ).join('')}</div>
    <div class="suggestions-titles" id="suggestionsTitles">${suggestions[0].windows.map(w => esc(w.process_name ? w.process_name.replace('.exe','') : '') + ': ' + esc(trunc(w.title||'', 20))).join('<br>')}</div>
    <div class="suggestions-actions"><button class="btn-primary deploy-btn" id="singleDeployBtn">DEPLOY</button></div>`;
  suggestionsContainer.querySelectorAll('.layout-thumb').forEach(el => {
    el.addEventListener('click', e => {
      suggestionsContainer.querySelectorAll('.layout-thumb').forEach(x => x.classList.remove('selected'));
      el.classList.add('selected');
      selectedLayout = suggestions[parseInt(el.dataset.idx)];
      document.getElementById('suggestionsTitles').innerHTML = selectedLayout.windows.map(w => esc(w.process_name ? w.process_name.replace('.exe','') : '') + ': ' + esc(trunc(w.title||'', 20))).join('<br>');
    });
  });
  document.getElementById('singleDeployBtn').addEventListener('click', async () => {
    if (selectedLayout) await dl(selectedLayout.windows, selectedLayout.name);
  });
}

function showToast(msg, dur) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div'); el.id='toast';
    el.style.cssText='position:fixed;bottom:30px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:#0ff;padding:8px 18px;border:1px solid rgba(0,240,255,0.3);border-radius:4px;z-index:99999;font-size:13px;white-space:nowrap;transition:opacity 0.3s';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => el.style.opacity = '0', dur || 3000);
}

async function dl(layout, name) {
  try { await api.minimizeSelf(); } catch {}
  await new Promise(r => setTimeout(r, 100));
  let results;
  try { results = await api.moveWindow(layout, name || ''); } catch (e) { results = [{hwnd:-1,success:false,error:e.message}]; }
  const ok = results.filter(r=>r.success).length, total = results.length;
  showToast(`${ok}/${total} windows moved [${name||'?'}]`);
  if (ok<total) console.log('move failures:', results.filter(r=>!r.success));
  modalOverlay.style.display='none'; state.selected.clear();
  await getD(); render();
}

async function showAM() {
  const hwnds = Array.from(state.selected);
  if (!hwnds.length) return;
  clearInterval(autoRefresh);
  modalOverlay.style.display = 'flex';
  suggestionsContainer.innerHTML = '<div class="loading">CALCULATING...</div>';
  try {
    renderSuggestions(suggestLayouts(hwnds));
  } catch { suggestionsContainer.innerHTML = '<div class="loading" style="color:var(--red)">FAILED</div>'; }
}

function ts(hwnd) {
  if (state.selected.has(hwnd)) state.selected.delete(hwnd); else state.selected.add(hwnd);
  render(); uab();
}

function uab() {
  const c=state.selected.size;
  actionBar.style.display=c>0?'flex':'none';
  selectedCount.textContent=`${c} selected`;
}

function render() {
  if (isRendering) return;
  isRendering = true;
  requestAnimationFrame(() => {
    renderSections();
    renderActive();
    renderStats();
    windowCount.textContent=`${state.windows.length} windows`;
    statusDot.style.background=state.windows.length>0?'var(--green)':'var(--orange)';
    uab();
    isRendering = false;
  });
}

function renderStats() {
  const c = statsCache;
  cpuValue.textContent = (c.cpu || 0) + '%';
  cpuBar.style.width = Math.min(c.cpu || 0, 100) + '%';
  memValue.textContent = (c.memory || 0) + '%';
  memBar.style.width = Math.min(c.memory || 0, 100) + '%';
}

function renderSections() {
  const apps = state.windows.filter(w => w.type === 'app');
  const browsers = state.windows.filter(w => w.type === 'browser');
  const pinnedHwnds = new Set(state.pinned.map(p => p.hwnd));
  const unpinnedApps = apps.filter(w => !pinnedHwnds.has(w.hwnd));
  const sel = state.selected;

  // Pinned section — only app-type items (no browser windows)
  const pinnedItems = state.pinned.filter(p => p.type !== 'browser').map(p => {
    const live = apps.find(w => w.hwnd === p.hwnd);
    if (live) return live;
    return { ...p, rect: null, is_active: false, is_minimized: false, is_pinned: true };
  });
  if (pinnedItems.length) {
    pinnedSection.style.display = '';
    pinnedCount.textContent = pinnedItems.length;
    pinnedGrid.innerHTML = pinnedItems.map(w => ccHtml({...w, is_open: w.is_open !== false}, sel, true)).join('');
    bindCC(pinnedGrid);
  } else {
    pinnedSection.style.display = 'none';
  }

  // Apps section (left panel scroll)
  appCount.textContent = unpinnedApps.length;
  appGrid.innerHTML = unpinnedApps.length ? unpinnedApps.map(w => ccHtml(w, sel, false)).join('') : '<div class="loading" style="padding:10px">无应用 NO APPS</div>';
  bindCC(appGrid);

  // Tabs section (right panel) - ALL browser windows, regardless of pin status
  let tabHtml = '';
  let totalTabs = 0;
  for (const bw of browsers) {
    if (bw.tabs && bw.tabs.length) {
      totalTabs += bw.tabs.length;
      tabHtml += `<div class="browser-group">`;
      tabHtml += `<div class="browser-group-header"><span class="bg-icon">${esc((bw.process_name||'?')[0].toUpperCase())}</span> ${esc(bw.process_name)}${pinnedHwnds.has(bw.hwnd) ? ' 📌' : ''}</div>`;
      tabHtml += `<div class="card-grid">`;
      for (const t of bw.tabs) {
        tabHtml += ccHtml({
          hwnd: bw.hwnd,
          tab_id: t.tab_id,
          title: t.title,
          process_name: bw.process_name,
          process_path: bw.process_path,
          type: 'tab',
          is_active: bw.is_active,
          is_minimized: bw.is_minimized,
          rect: bw.rect,
        }, sel, false);
      }
      tabHtml += `</div></div>`;
    } else {
      totalTabs++;
      tabHtml += `<div class="browser-group">`;
      tabHtml += `<div class="browser-group-header"><span class="bg-icon">${esc((bw.process_name||'?')[0].toUpperCase())}</span> ${esc(bw.process_name)}${pinnedHwnds.has(bw.hwnd) ? ' 📌' : ''}</div>`;
      tabHtml += `<div class="card-grid">${ccHtml(bw, sel, false)}</div></div>`;
    }
  }
  tabGrid.innerHTML = tabHtml || '<div class="loading" style="padding:10px">无页签 NO TABS</div>';
  tabCount.textContent = totalTabs;
  bindCC(tabGrid);
}

function ccHtml(w, sel, isPinned) {
  const active = w.hwnd === state.activeHwnd;
  const selected = sel.has(w.hwnd);
  const minimized = w.is_minimized;
  const isClosed = isPinned && w.is_open === false;
  const cls = ['compact-card',
    active ? 'is-active' : '',
    selected ? 'is-selected' : '',
    minimized ? 'is-minimized' : '',
    isPinned ? 'is-pinned' : '',
    isClosed ? 'is-closed' : '',
  ].filter(Boolean).join(' ');
  const init = (w.process_name||'?')[0].toUpperCase();
  const tid = w.tab_id !== undefined ? ` data-tab-id="${w.tab_id}"` : '';
  const pp = w.process_path || '';
  return `<div class="${cls}" data-hwnd="${w.hwnd}"${tid} data-pp="${esc(pp)}">
    <div class="cc-check" data-toggle="${w.hwnd}">${selected?'&#10003;':''}</div>
    ${active ? '<div class="cc-badge"></div>' : ''}
    <div class="cc-icon">
      <img data-src="${esc(w.process_path)}" alt="" style="display:none">
      <div class="cc-placeholder">${esc(init)}</div>
    </div>
    <div class="cc-title" title="${esc(w.title)}">${esc(trunc(w.title, 14))}</div>
    ${isPinned
      ? `<button class="cc-pin-btn" data-unpin="${w.hwnd}" title="Unpin">✕</button>`
      : `<button class="cc-pin-btn" data-pin="${w.hwnd}" data-title="${esc(w.title)}" data-proc="${esc(w.process_name)}" data-path="${esc(w.process_path||'')}" title="Pin">📌</button>`
    }
  </div>`;
}

function bindCC(container) {
  container.querySelectorAll('.compact-card').forEach(card => {
    card.addEventListener('click', e => {
      const check = e.target.closest('.cc-check');
      const pinBtn = e.target.closest('.cc-pin-btn');
      if (pinBtn) return;
      const hwnd = parseInt(card.dataset.hwnd);
      const pp = card.dataset.pp || '';
      if (card.classList.contains('is-closed')) {
        // Closed pinned item → launch executable fresh
        if (pp) activateWindow(hwnd, pp);
        return;
      }
      if (check) {
        ts(hwnd);
      } else if (card.dataset.tabId !== undefined) {
        activateTab(hwnd, parseInt(card.dataset.tabId));
      } else {
        activateWindow(hwnd, pp);
      }
    });
  });
  container.querySelectorAll('.cc-pin-btn[data-pin]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      pw(parseInt(btn.dataset.pin), btn.dataset.title, btn.dataset.proc, btn.dataset.path);
    });
  });
  container.querySelectorAll('.cc-pin-btn[data-unpin]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      upw(parseInt(btn.dataset.unpin));
    });
  });
  container.querySelectorAll('.cc-icon img').forEach(img => {
    const src = img.dataset.src;
    if (src) api.getIcon(src).then(d => {
      if (d) { img.src = d; img.style.display = ''; img.nextElementSibling.style.display = 'none'; }
    }).catch(() => {});
  });
}

function renderActive() {
  const a = state.windows.find(w => w.hwnd === state.activeHwnd);
  if (a) {
    activeTitle.textContent = a.title;
    activeProcess.textContent = (a.process_name||'unknown').replace('.exe','');
    if (a.process_path) api.getIcon(a.process_path).then(d => { if (d) activeIcon.innerHTML = `<img src="${d}">`; }).catch(() => {});
  } else {
    activeTitle.textContent = '-'; activeProcess.textContent = '-'; activeIcon.innerHTML = '';
  }
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (modalOverlay.style.display === 'flex') closeModal();
    else { state.selected.clear(); render(); }
  }
  if ((e.ctrlKey||e.metaKey) && e.key === 'a') { e.preventDefault(); state.windows.forEach(w => state.selected.add(w.hwnd)); render(); }
});

function closeModal() {
  modalOverlay.style.display = 'none';
  if (!autoRefresh) autoRefresh = setInterval(rf, 6000);
}

$('btnRefresh').addEventListener('click', async () => rf());
$('btnArrange').addEventListener('click', showAM);
$('btnClearSel').addEventListener('click', () => { state.selected.clear(); render(); });
$('modalClose').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) closeModal(); });

async function rf() {
  try { await Promise.all([getD(), getP(), refreshStats()]); render(); }
  catch (e) { showError('CONNECTION LOST', e.message||''); }
}

let autoRefresh = setInterval(rf, 6000);

(async function init() { try { await rf(); } catch(e) { showError('FAILED TO LOAD', e.message); } })();
