(() => {
  'use strict';

  // Минимальные полифилы для старых WebView (Android 7 и подобных)
  if (typeof Element !== 'undefined') {
    if (!Element.prototype.append) {
      Element.prototype.append = function () {
        for (let i = 0; i < arguments.length; i++) {
          const a = arguments[i];
          this.appendChild(typeof a === 'string' ? document.createTextNode(a) : a);
        }
      };
    }
    if (!Element.prototype.replaceChildren) {
      Element.prototype.replaceChildren = function () {
        while (this.firstChild) this.removeChild(this.firstChild);
        this.append.apply(this, arguments);
      };
    }
  }
  if (typeof DocumentFragment !== 'undefined' && !DocumentFragment.prototype.append) {
    DocumentFragment.prototype.append = function () {
      for (let i = 0; i < arguments.length; i++) {
        const a = arguments[i];
        this.appendChild(typeof a === 'string' ? document.createTextNode(a) : a);
      }
    };
  }
  if (!String.prototype.padStart) {
    String.prototype.padStart = function (len, pad) {
      let s = String(this);
      pad = pad == null ? ' ' : String(pad);
      while (s.length < len) s = pad + s;
      return s.slice(-Math.max(len, s.length));
    };
  }

  // Настройки приложения: в браузере/ПК — localStorage, в Android-приложении
  // дополнительно дублируем в SharedPreferences через мост (не сбрасываются при перезапуске/обновлении).
  function storeGet(key) {
    try {
      if (window.AndroidBridge && typeof AndroidBridge.getPref === 'function') {
        const v = AndroidBridge.getPref(key, null);
        if (v !== null && v !== undefined && v !== '') return String(v);
      }
    } catch (e) {}
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function storeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
    try {
      if (window.AndroidBridge && typeof AndroidBridge.setPref === 'function') {
        AndroidBridge.setPref(key, String(value));
      }
    } catch (e) {}
  }

  const BASE_COLS = 52;
  const A4_RATIO = 297 / 210; // высота / ширина листа A4 (портрет, 1 : 1.414)

  // Версия приложения и репозиторий, из Releases которого проверяются обновления.
  // При выпуске новой версии обновите APP_VERSION, version в desktop/package.json,
  // а также versionName/versionCode в AndroidManifest.xml и android/build.ps1.
  const APP_VERSION = '1.3.0';
  const APP_RELEASE_REPO = 'anteaterantibus-tech/Manuscript';

  const FONT_CHOICES = {
    courier: '"Courier New", Courier, "Nimbus Mono PS", "Liberation Mono", monospace',
    ptmono: '"PT Mono", "Courier New", Courier, monospace',
    robotomono: '"Roboto Mono", "Courier New", Courier, monospace',
    consolas: 'Consolas, "Courier New", Courier, monospace',
    cascadia: '"Cascadia Mono", Consolas, "Courier New", monospace',
    system: 'ui-monospace, "SFMono-Regular", "DejaVu Sans Mono", "Liberation Mono", monospace',
  };

  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const sheet = $('sheet');
  const typedEl = $('typed');
  const caret = $('caret');
  const pinsLayer = $('pinsLayer');
  const ta = $('input');
  const thumbsEl = $('thumbs');
  const railEmpty = $('railEmpty');
  const railCount = $('railCount');
  const railToggleEl = $('railToggle');
  const RAIL_COLLAPSED_KEY = 'typewriter.railCollapsed.v1';
  let railCollapsed = false;
  try { railCollapsed = storeGet(RAIL_COLLAPSED_KEY) === '1'; } catch (e) {}

  function applyRailCollapsed() {
    document.body.classList.toggle('rail-collapsed', railCollapsed);
    if (!railToggleEl) return;
    railToggleEl.setAttribute('aria-expanded', String(!railCollapsed));
    const label = railCollapsed ? t('railToggleShow') : t('railToggleHide');
    railToggleEl.title = label;
    railToggleEl.setAttribute('aria-label', label);
    railToggleEl.textContent = railCollapsed ? '▾' : '▴';
  }

  let suppressRailToggleUntil = 0;
  function setRailCollapsed(next) {
    if (railCollapsed === next) return;
    railCollapsed = next;
    storeSet(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0');
    scheduleAppSettingsSave();
    applyRailCollapsed();
    requestAnimationFrame(() => resize());
  }

  function toggleRailCollapsed() {
    if (performance.now() < suppressRailToggleUntil) return;
    setRailCollapsed(!railCollapsed);
  }

  if (railToggleEl) railToggleEl.addEventListener('click', toggleRailCollapsed);

  // Свайп по панели в портрете: вверх — спрятать, вниз по язычку — показать
  const railEl = $('rail');
  if (railEl) {
    let railSwipe = null;
    railEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (e.target.closest('.thumbs, .rail-foot')) return;
      railSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }, { passive: true });
    railEl.addEventListener('pointerup', (e) => {
      if (!railSwipe || e.pointerId !== railSwipe.id) return;
      const dy = e.clientY - railSwipe.y;
      const dx = e.clientX - railSwipe.x;
      railSwipe = null;
      if (window.innerHeight < window.innerWidth) return;
      if (Math.abs(dy) < 36 || Math.abs(dy) < Math.abs(dx) * 1.4) return;
      if (dy < 0 && !railCollapsed) {
        suppressRailToggleUntil = performance.now() + 450;
        setRailCollapsed(true);
      } else if (dy > 0 && railCollapsed) {
        suppressRailToggleUntil = performance.now() + 450;
        setRailCollapsed(false);
      }
    });
    railEl.addEventListener('pointercancel', () => { railSwipe = null; });
  }
  const exportAll = $('exportAll');
  const pullBtn = $('pullBtn');
  const sheetPaper = sheet.querySelector('.sheet-paper');
  const rulesEl = sheet.querySelector('.rules');
  const marginLineEl = sheet.querySelector('.margin-line');

  const mctx = document.createElement('canvas').getContext('2d');

  /* ---------- настройки шрифта ---------- */

  const FONT_DEFAULTS = {
    family: 'courier',
    scale: 1,
    weight: 700,
    color: '#1c1926',
    rough: true,
    spell: true,
  };

  function loadCfg(key, defaults, sanitize) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const merged = Object.assign({}, defaults, JSON.parse(raw));
        return sanitize ? sanitize(merged) : merged;
      }
    } catch (e) { /* localStorage может быть недоступен */ }
    return Object.assign({}, defaults);
  }

  function saveCfg(key, cfg) {
    try { localStorage.setItem(key, JSON.stringify(cfg)); } catch (e) {}
  }

  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    if (!isFinite(n)) return { r: 0, g: 0, b: 0 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function sanitizeFontCfg(c) {
    if (!FONT_CHOICES[c.family]) c.family = FONT_DEFAULTS.family;
    c.scale = [0.85, 1, 1.18].includes(Number(c.scale)) ? Number(c.scale) : 1;
    c.weight = Number(c.weight) === 400 ? 400 : 700;
    if (!/^#[0-9a-f]{6}$/i.test(c.color || '')) c.color = FONT_DEFAULTS.color;
    c.rough = !!c.rough;
    c.spell = c.spell !== false;
    return c;
  }

  // прежние общие настройки — используются только для старых проектов, где своих ещё нет
  const LEGACY_FONT = loadCfg('typewriter.font.v2', FONT_DEFAULTS, sanitizeFontCfg);
  const fontCfg = Object.assign({}, FONT_DEFAULTS, LEGACY_FONT);

  /* ---------- настройки линейки ---------- */

  const RULE_DEFAULTS = {
    on: true,
    type: 'lines',
    step: 1,
    color: '#485e96',
    opacity: 0.15,
    width: 1,
    margin: true,
  };

  function sanitizeRuleCfg(c) {
    c.on = !!c.on;
    c.margin = !!c.margin;
    c.type = ['lines', 'grid', 'dots'].includes(c.type) ? c.type : 'lines';
    c.step = [0.5, 1, 2].includes(Number(c.step)) ? Number(c.step) : 1;
    c.width = [1, 1.5, 2.5].includes(Number(c.width)) ? Number(c.width) : 1;
    c.opacity = Math.max(0.05, Math.min(0.6, Number(c.opacity) || 0.15));
    if (!/^#[0-9a-f]{6}$/i.test(c.color || '')) c.color = RULE_DEFAULTS.color;
    return c;
  }

  const LEGACY_RULES = loadCfg('typewriter.rules.v1', RULE_DEFAULTS, sanitizeRuleCfg);
  const ruleCfg = Object.assign({}, RULE_DEFAULTS, LEGACY_RULES);

  /* ---------- структура страницы (поля, интервал, абзацный отступ) ---------- */

  const LAYOUT_DEFAULTS = {
    padLeft: 0.07,
    padRight: 0.07,
    padTop: 0.075,
    padBottom: 0.07,
    lineHeight: 1.6,
    indent: 0,
  };

  function sanitizeLayoutCfg(c) {
    const num = (v, def, min, max) => {
      const n = Number(v);
      return isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
    };
    c.padLeft = num(c.padLeft, LAYOUT_DEFAULTS.padLeft, 0.03, 0.24);
    c.padRight = num(c.padRight, LAYOUT_DEFAULTS.padRight, 0.03, 0.24);
    c.padTop = num(c.padTop, LAYOUT_DEFAULTS.padTop, 0.03, 0.24);
    c.padBottom = num(c.padBottom, LAYOUT_DEFAULTS.padBottom, 0.03, 0.24);
    c.lineHeight = num(c.lineHeight, LAYOUT_DEFAULTS.lineHeight, 1.1, 2.4);
    c.indent = Math.max(0, Math.min(12, Math.round(Number(c.indent) || 0)));
    return c;
  }

  const layoutCfg = Object.assign({}, LAYOUT_DEFAULTS);

  // Шрифт, линейка и структура страницы хранятся в каждом проекте отдельно
  function loadProjectTextSettings(p) {
    const f = sanitizeFontCfg(Object.assign({}, FONT_DEFAULTS, (p && p.font && typeof p.font === 'object') ? p.font : LEGACY_FONT));
    const r = sanitizeRuleCfg(Object.assign({}, RULE_DEFAULTS, (p && p.rules && typeof p.rules === 'object') ? p.rules : LEGACY_RULES));
    const l = sanitizeLayoutCfg(Object.assign({}, LAYOUT_DEFAULTS, (p && p.layout && typeof p.layout === 'object') ? p.layout : LAYOUT_DEFAULTS));
    Object.assign(fontCfg, f);
    Object.assign(ruleCfg, r);
    Object.assign(layoutCfg, l);
  }

  function persistProjectTextSettings() {
    if (!activeProject) return;
    activeProject.font = Object.assign({}, fontCfg);
    activeProject.rules = Object.assign({}, ruleCfg);
    activeProject.layout = Object.assign({}, layoutCfg);
    activeProject.updatedAt = Date.now();
    if (activeProject.id) scheduleSave();
  }

  /* ---------- зачёркивание исправлений (режим эмуляции печатной машинки) ---------- */

  let strikeRanges = [];

  function mergeStrikeRanges(ranges) {
    const list = (ranges || []).filter((r) => Array.isArray(r) && r.length >= 2)
      .map((r) => [Math.max(0, Math.floor(Number(r[0]) || 0)), Math.max(0, Math.floor(Number(r[1]) || 0))])
      .filter((r) => r[1] > r[0])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [];
    for (const r of list) {
      if (out.length && r[0] <= out[out.length - 1][1]) {
        out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]);
      } else {
        out.push([r[0], r[1]]);
      }
    }
    return out;
  }

  function sanitizeStrikes(raw) {
    return Array.isArray(raw) ? mergeStrikeRanges(raw) : [];
  }

  function isStruckIn(ranges, idx) {
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (idx < r[0]) return false;
      if (idx < r[1]) return true;
    }
    return false;
  }

  function isStruck(idx) {
    return isStruckIn(strikeRanges, idx);
  }

  function adjustStrikesForChange(ovStart, ovEnd, newLen) {
    if (!strikeRanges.length) return;
    const delta = newLen - (ovEnd - ovStart);
    const out = [];
    for (const [a, b] of strikeRanges) {
      if (a < ovStart) out.push([a, Math.min(b, ovStart)]);
      if (b > ovEnd) out.push([Math.max(a, ovEnd) + delta, b + delta]);
    }
    strikeRanges = mergeStrikeRanges(out);
  }

  function loadPageStrikes(pg) {
    strikeRanges = sanitizeStrikes(pg && pg.strikes);
  }

  function persistProjectStrikes() {
    const pg = activePage();
    if (!pg) return;
    pg.strikes = strikeRanges.map((r) => [r[0], r[1]]);
    activeProject.updatedAt = Date.now();
    scheduleSave();
  }

  function addStrikeRange(from, to) {
    strikeRanges = mergeStrikeRanges(strikeRanges.concat([[from, to]]));
  }

  /* ---------- явные листы проекта (без автопереноса на следующую страницу) ---------- */

  function emptyPageObj() {
    return { text: '', strikes: [], notes: [] };
  }

  function sanitizePageObj(pg) {
    const o = (pg && typeof pg === 'object') ? pg : {};
    const text = typeof pg === 'string' ? pg : (typeof o.text === 'string' ? o.text : '');
    const strikes = Array.isArray(o.strikes) ? sanitizeStrikes(o.strikes) : [];
    const notes = Array.isArray(o.notes) ? o.notes.filter((n) => n && typeof n === 'object').map((n, i) => ({
      id: typeof n.id === 'string' && n.id ? n.id : ('n' + i + '_' + Date.now().toString(36)),
      type: PIN_TYPES.includes(n.type) ? n.type : 'pin',
      anchor: Math.max(0, Math.round(Number(n.anchor) || 0)),
    })) : [];
    return { text, strikes, notes };
  }

  function sanitizePages(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map(sanitizePageObj);
  }

  function activePage() {
    if (!activeProject || !Array.isArray(activeProject.pages)) return null;
    if (curPage < 0 || curPage >= activeProject.pages.length) return null;
    return activeProject.pages[curPage] || null;
  }

  function syncCurrentPageState() {
    const pg = activePage();
    if (!pg) return;
    pg.text = ta.value;
    pg.strikes = strikeRanges.map((r) => [r[0], r[1]]);
  }

  function projectHasAnyText(p) {
    if (!p) return false;
    if (Array.isArray(p.pages)) return p.pages.some((pg) => pg && /\S/.test(String(pg.text || '')));
    return /\S/.test(String(p.text || ''));
  }

  function pageLayoutFor(pg, g) {
    const gg = g || geo || { cols: BASE_COLS, rows: 28 };
    return layoutText((pg && pg.text) || '', gg.cols, gg.rows, layoutCfg.indent);
  }

  // Разбивает старый проект (один текст на весь документ) на отдельные листы
  function splitLegacyProjectPages(text, cols, rows, indent, legacyStrikes, legacyNotes) {
    const src = String(text || '');
    const lay = layoutText(src, cols, rows, indent);
    const strikeList = Array.isArray(legacyStrikes) ? legacyStrikes
      .filter((r) => Array.isArray(r) && r.length >= 2)
      .map((r) => [Math.max(0, Math.floor(Number(r[0]) || 0)), Math.max(0, Math.floor(Number(r[1]) || 0))])
      .filter((r) => r[1] > r[0]) : [];
    const noteList = Array.isArray(legacyNotes) ? legacyNotes.filter((n) => n && typeof n === 'object') : [];
    const pages = [];
    const ranges = [];
    for (let pi = 0; pi < lay.pages.length; pi++) {
      const plines = lay.pages[pi] || [];
      const start = plines.length ? plines[0].start : src.length;
      const end = plines.length ? plines[plines.length - 1].end : src.length;
      const pg = { text: src.slice(start, end), strikes: [], notes: [] };
      for (const [a, b] of strikeList) {
        const aa = Math.max(a, start);
        const bb = Math.min(b, end);
        if (bb > aa) pg.strikes.push([aa - start, bb - start]);
      }
      pages.push(pg);
      ranges.push({ pg, start, end });
    }
    if (!pages.length) {
      pages.push(emptyPageObj());
      ranges.push({ pg: pages[0], start: 0, end: 0 });
    }
    for (const n of noteList) {
      const anchor = Math.max(0, Math.round(Number(n.anchor) || 0));
      let target = ranges[ranges.length - 1];
      for (const r of ranges) {
        if (anchor >= r.start && anchor <= r.end) { target = r; break; }
      }
      const local = Math.max(0, Math.min(target.pg.text.length, anchor - target.start));
      target.pg.notes.push({
        id: typeof n.id === 'string' && n.id ? n.id : ('n' + target.pg.notes.length + '_' + Date.now().toString(36)),
        type: PIN_TYPES.includes(n.type) ? n.type : 'pin',
        anchor: local,
      });
    }
    for (const pg of pages) pg.strikes = sanitizeStrikes(pg.strikes);
    return pages;
  }

  function ensureProjectPages(p, g) {
    if (!p) return [];
    if (Array.isArray(p.pages)) return p.pages;
    const gg = g || { cols: BASE_COLS, rows: 28 };
    const indent = (p.layout && Number(p.layout.indent)) || (layoutCfg && Number(layoutCfg.indent)) || 0;
    p.pages = splitLegacyProjectPages(p.text || '', gg.cols, gg.rows, indent, p.strikes, p.notes);
    return p.pages;
  }

  function fontStack() {
    return FONT_CHOICES[fontCfg.family] || FONT_CHOICES.courier;
  }

  function fontCss(px) {
    return `${fontCfg.weight} ${px}px ${fontStack()}`;
  }

  function applyFontStyle() {
    stage.style.setProperty('--font-stack', fontStack());
    stage.style.setProperty('--font-weight', String(fontCfg.weight));
    stage.style.setProperty('--ink-color', fontCfg.color);
  }

  function ruleRgba(alphaMul = 1) {
    const { r, g, b } = hexToRgb(ruleCfg.color);
    const a = Math.min(0.9, ruleCfg.opacity * alphaMul);
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
  }

  function applyPaperStyle() {
    if (!geo) return;
    const col = ruleRgba(1);
    const thick = ruleCfg.width;
    const stepPx = geo.lh * ruleCfg.step;

    if (!ruleCfg.on) {
      rulesEl.style.backgroundImage = 'none';
      marginLineEl.style.display = 'none';
      return;
    }

    if (ruleCfg.type === 'dots') {
      const dotR = Math.max(0.9, geo.fs * 0.045 * (ruleCfg.width >= 1.5 ? 1.35 : 1));
      const c2 = ruleRgba(1.35);
      rulesEl.style.backgroundImage = `radial-gradient(circle at 50% 50%, ${c2} 0, ${c2} ${dotR.toFixed(2)}px, transparent ${(dotR + 0.7).toFixed(2)}px)`;
      rulesEl.style.backgroundSize = `${geo.cw.toFixed(2)}px ${stepPx.toFixed(2)}px`;
    } else {
      const h = `repeating-linear-gradient(to bottom, transparent 0, transparent ${(stepPx - thick).toFixed(2)}px, ${col} ${(stepPx - thick).toFixed(2)}px, ${col} ${stepPx.toFixed(2)}px)`;
      if (ruleCfg.type === 'grid') {
        const v = `repeating-linear-gradient(to right, transparent 0, transparent ${(geo.cw - thick).toFixed(2)}px, ${col} ${(geo.cw - thick).toFixed(2)}px, ${col} ${geo.cw.toFixed(2)}px)`;
        rulesEl.style.backgroundImage = `${h}, ${v}`;
      } else {
        rulesEl.style.backgroundImage = h;
      }
      rulesEl.style.backgroundSize = 'auto';
    }

    marginLineEl.style.display = ruleCfg.margin ? '' : 'none';
    marginLineEl.style.background = ruleRgba(1.9);
  }

  let geo = null;
  let slotY = 0;
  let caretTop = 0;
  let layout = null;
  let curPage = 0;
  let curLine = 0;
  let lastCompleted = -1;
  let prevValue = '';
  let lastKeyClick = -1000;
  const SOUND_KEY = 'typewriter.sound.v1';
  function loadSoundOn() {
    try {
      const v = storeGet(SOUND_KEY);
      if (v === '0') return false;
      if (v === '1') return true;
    } catch (e) {}
    return true;
  }
  let soundOn = loadSoundOn();
  function saveSoundOn() {
    storeSet(SOUND_KEY, soundOn ? '1' : '0');
  }

  /* ---------- проекты ---------- */

  const PROJECTS_KEY = 'typewriter.projects.v1';
  const COVER_PRESETS = ['paper', 'ink', 'kraft', 'blueprint', 'olive'];
  const PROJECT_STATUSES = ['new', 'active', 'paused', 'done'];
  const STATUS_LABELS = {
    ru: { new: 'Новый', active: 'В работе', paused: 'На паузе', done: 'Закончен' },
    en: { new: 'New', active: 'In progress', paused: 'On hold', done: 'Finished' },
  };
  const STATUS_STAMP_COLORS = {
    new: '#3a72c4', active: '#c43d2e', paused: '#b3761a', done: '#2f8a55',
  };
  function statusLabel(id) {
    const s = PROJECT_STATUSES.includes(id) ? id : 'new';
    return (STATUS_LABELS[lang] && STATUS_LABELS[lang][s]) || STATUS_LABELS.ru[s];
  }
  function applyStampToEl(el, status) {
    if (!el) return;
    const s = PROJECT_STATUSES.includes(status) ? status : 'new';
    el.className = 'cover-stamp show stamp-' + s;
    el.textContent = statusLabel(s);
  }

  /* ---------- шаблоны проекта (выбираются при создании) ---------- */

  const PROJECT_TEMPLATES = {
    // свободный — текущий стиль приложения, не меняется
    free: {
      name: { ru: 'Свободный', en: 'Free' },
      desc: { ru: 'Текущий свободный стиль: как раньше — свой шрифт, линейка и поля.', en: 'The current free style: same font, rules and margins as before.' },
      cover: 'paper',
      font: { family: 'courier', scale: 1, weight: 700, color: '#1c1926', rough: true },
      rules: { on: true, type: 'lines', step: 1, color: '#485e96', opacity: 0.15, width: 1, margin: true },
      layout: { padLeft: 0.07, padRight: 0.07, padTop: 0.075, padBottom: 0.07, lineHeight: 1.6, indent: 0 },
    },
    // рукопись: 12 pt, поля 1 дюйм, двойной интервал, абзацный отступ 0,5 дюйма (Shunn)
    book: {
      name: { ru: 'Книга', en: 'Book' },
      desc: { ru: 'Рукопись: шрифт 12 pt, поля 1 дюйм, двойной интервал, абзац с отступом 0,5 дюйма.', en: 'Manuscript: 12 pt type, 1-inch margins, double spacing, 0.5-inch paragraph indent.' },
      cover: 'ink',
      font: { family: 'courier', scale: 0.85, weight: 400, color: '#1c1926', rough: false },
      rules: { on: false, type: 'lines', step: 1, color: '#485e96', opacity: 0.15, width: 1, margin: true },
      layout: { padLeft: 0.121, padRight: 0.121, padTop: 0.121, padBottom: 0.121, lineHeight: 2.0, indent: 5 },
    },
    // сценарий: Courier 12 pt, слева 1,5 дюйма, справа/сверху/снизу 1 дюйм, одинарный интервал
    script: {
      name: { ru: 'Сценарий', en: 'Screenplay' },
      desc: { ru: 'Сценарий: Courier 12 pt, слева 1,5″, остальные поля 1″, одинарный интервал, без линеек.', en: 'Screenplay: Courier 12 pt, 1.5″ left margin, 1″ other margins, single spacing, no rules.' },
      cover: 'blueprint',
      font: { family: 'courier', scale: 0.85, weight: 400, color: '#1c1926', rough: false },
      rules: { on: false, type: 'lines', step: 1, color: '#485e96', opacity: 0.15, width: 1, margin: true },
      layout: { padLeft: 0.181, padRight: 0.121, padTop: 0.121, padBottom: 0.121, lineHeight: 1.2, indent: 0 },
    },
    // заметки: компактный шрифт, тетрадная линейка с полем, поля 0,7–0,8 дюйма
    note: {
      name: { ru: 'Заметка', en: 'Note' },
      desc: { ru: 'Заметки: компактный шрифт, линейка с полем слева, полуторный интервал, без абзацного отступа.', en: 'Notes: compact type, ruled lines with a left margin, 1.5 spacing, no paragraph indent.' },
      cover: 'kraft',
      font: { family: 'robotomono', scale: 0.85, weight: 400, color: '#1c1926', rough: false },
      rules: { on: true, type: 'lines', step: 1, color: '#485e96', opacity: 0.22, width: 1, margin: true },
      layout: { padLeft: 0.08, padRight: 0.07, padTop: 0.07, padBottom: 0.07, lineHeight: 1.5, indent: 0 },
    },
    // стихи: 12 pt, поля 1 дюйм, построчно, одинарный интервал, без линеек и отступа
    poetry: {
      name: { ru: 'Стихи', en: 'Poetry' },
      desc: { ru: 'Стихи: шрифт 12 pt, поля 1 дюйм, построчно, одинарный интервал, без линеек.', en: 'Poetry: 12 pt type, 1-inch margins, line breaks kept, single spacing, no rules.' },
      cover: 'olive',
      font: { family: 'courier', scale: 0.85, weight: 400, color: '#1c1926', rough: false },
      rules: { on: false, type: 'lines', step: 1, color: '#485e96', opacity: 0.15, width: 1, margin: true },
      layout: { padLeft: 0.121, padRight: 0.121, padTop: 0.121, padBottom: 0.121, lineHeight: 1.35, indent: 0 },
    },
  };

  function templateId(id) {
    return PROJECT_TEMPLATES[id] ? id : 'free';
  }
  function templateLabel(id) {
    const tid = templateId(id);
    return PROJECT_TEMPLATES[tid].name[lang] || PROJECT_TEMPLATES[tid].name.ru;
  }
  function templateDesc(id) {
    const tid = templateId(id);
    return PROJECT_TEMPLATES[tid].desc[lang] || PROJECT_TEMPLATES[tid].desc.ru;
  }
  function templateFont(id) {
    return Object.assign({}, FONT_DEFAULTS, PROJECT_TEMPLATES[templateId(id)].font);
  }
  function templateRules(id) {
    return Object.assign({}, RULE_DEFAULTS, PROJECT_TEMPLATES[templateId(id)].rules);
  }
  function templateLayout(id) {
    return sanitizeLayoutCfg(Object.assign({}, LAYOUT_DEFAULTS, PROJECT_TEMPLATES[templateId(id)].layout));
  }
  const PIN_TYPES = ['pin', 'question', 'star', 'check', 'heart', 'flag', 'idea', 'smile'];
  const PIN_SYMBOLS = { pin: '!', question: '?', star: '★', check: '✓', heart: '♥', flag: '⚑', idea: '⚡', smile: '☺' };
  const PIN_COLORS = {
    pin: ['#c94a3d', '#ffffff'],
    question: ['#3f6fb5', '#ffffff'],
    star: ['#e2b23c', '#3a2906'],
    check: ['#3f8a5a', '#ffffff'],
    heart: ['#b0477f', '#ffffff'],
    flag: ['#d9772f', '#ffffff'],
    idea: ['#6b5bd2', '#ffffff'],
    smile: ['#2f8f9d', '#ffffff'],
  };

  /* ---------- варианты дизайна (сцена + машинка + бумага) ---------- */

  const THEMES = {
    wood: {
      name: 'Мастерская',
      desc: 'Тёплое дерево, классическая тёмная машинка',
      desk: '#4b2f22',
      machine: '#2d2623',
      paper: '#f8f2e4',
    },
    midnight: {
      name: 'Ночная смена',
      desc: 'Синий полумрак, тонкая машинка с подсветкой',
      desk: '#1c2c48',
      machine: '#182334',
      paper: '#eff3f8',
    },
    baize: {
      name: 'Библиотека',
      desc: 'Зелёное сукно и машинка из ореха с латунью',
      desk: '#234b39',
      machine: '#4d3521',
      paper: '#f8f2e2',
    },
    studio: {
      name: 'Светлая студия',
      desc: 'Светлый чертёжный стол и эмалевая машинка',
      desk: '#d2c9b8',
      machine: '#e4ddcf',
      paper: '#ffffff',
    },
    sepia: {
      name: 'Сепия',
      desc: 'Старое фото, бронзовая машинка, пожелтевшая бумага',
      desk: '#5f4228',
      machine: '#3a2c1c',
      paper: '#f0e2c6',
    },
    cyber: {
      name: 'Киберпанк',
      desc: 'Неон, голографическая бумага и ультрасовременная машинка',
      desk: '#0d1738',
      machine: '#162d78',
      paper: '#ecf8ff',
    },
  };
  const THEME_KEY = 'typewriter.theme.v1';
  function loadTheme() {
    try {
      const id = storeGet(THEME_KEY);
      if (id && THEMES[id]) return id;
    } catch (e) {}
    return 'wood';
  }
  let themeId = loadTheme();
  function applyTheme(id) {
    if (!THEMES[id]) id = 'wood';
    themeId = id;
    Object.keys(THEMES).forEach((t) => document.body.classList.remove('theme-' + t));
    document.body.classList.add('theme-' + id);
  }

  const THEME_EN = {
    wood: { name: 'Workshop', desc: 'Warm wood, classic dark typewriter' },
    midnight: { name: 'Night Shift', desc: 'Blue twilight, slim typewriter with a glow' },
    baize: { name: 'Library', desc: 'Green baize and a walnut typewriter with brass' },
    studio: { name: 'Light Studio', desc: 'Bright drafting desk and enamel typewriter' },
    sepia: { name: 'Sepia', desc: 'Old photo, bronze typewriter, aged paper' },
    cyber: { name: 'Cyberpunk', desc: 'Neon, holographic paper and an ultra-modern typewriter' },
  };

  /* ============================================================
     ЯЗЫК ИНТЕРФЕЙСА (RU / EN)
     ============================================================ */

  const LANG_KEY = 'typewriter.lang.v1';
  function loadLang() {
    try {
      const l = storeGet(LANG_KEY);
      if (l === 'en' || l === 'ru') return l;
    } catch (e) {}
    return 'ru';
  }
  let lang = loadLang();

  const I18N = {
    ru: {
      appTitle: 'Манускрипт',
      sheets: 'Листов: {n}',
      sheet: 'Лист {n}',
      openSheetTitle: 'Вернуть лист {n} в машинку для редактирования',
      deleteSheetTitle: 'Удалить лист {n}',
      confirmDelSheet: 'Удалить лист {n}?',
      confirmDelSheetText: 'Лист будет удалён из проекта вместе с текстом на нём. Это действие нельзя отменить.',
      confirmDelProject: 'Удалить проект «{name}»?\nТекст и листы будут удалены.',
      coverBtn: 'Настройки проекта',
      deleteBtn: 'Удалить',
      deleteProjectTitle: 'Удалить проект',
      openProjectTitle: 'Открыть проект',
      projectMeta: 'листов: {s} · знаков: {c}',
      untitled: 'Без названия',
      newProject: 'Новый проект',
      editProject: 'Настройки проекта',
      createBtn: 'Создать',
      saveBtn: 'Сохранить',
      syncNowTxt: 'Синхронизация…',
      syncDone: 'Синхронизировано: {d}',
      syncError: 'Ошибка: {e}',
      syncNever: 'Синхронизация ещё не выполнялась',
      syncNotConfiguredApp: 'Синхронизация не настроена — проекты хранятся только на этом устройстве.',
      syncNotConfiguredBrowser: 'Внешняя синхронизация не настроена.',
      syncWrongCode: 'неверный код доступа',
      syncUnavailable: 'сервер недоступен',
      syncHintApp: 'Сервер синхронизации (VPS или ПК в сети) — чтобы проекты были доступны с любого устройства:',
      syncHintPc: 'Облачный сервер (VPS) — синхронизация из любой точки. Можно не заполнять, если хватает этого компьютера:',
      timerDone: 'Готово!',
      timerPause: 'Пауза',
      timerResume: 'Продолжить',
      railToggleHide: 'Свернуть листы',
      railToggleShow: 'Показать листы',
      soundOnTxt: 'Звук: вкл',
      soundOffTxt: 'Звук: выкл',
      langName: 'Русский',
      updateStatusBase: 'Версия {v}',
      updateStatusChecking: 'Версия {v} · Проверка…',
      updateStatusLatest: 'Версия {v} · У вас последняя версия',
      updateStatusAvailable: 'Версия {v} · Доступна версия {new}',
      updateStatusError: 'Версия {v} · Не удалось проверить обновления',
      updateCheckBtn: 'Проверить обновления',
      updateCheckingBtn: 'Проверка…',
      updateModalKicker: 'Обновление из репозитория',
      updateModalTitle: 'Доступна новая версия',
      updateModalText: 'В репозитории опубликована версия {v}. Скачайте обновление и установите поверх текущей версии — проекты и настройки сохранятся.',
      updateFileInfo: 'Файл: {name} · {size}',
      updateFilePage: 'Откроется страница релиза на GitHub.',
      updateLater: 'Позже',
      updateDownload: 'Скачать',
      updateSizeMb: 'МБ',
    },
    en: {
      appTitle: 'Manuscript',
      sheets: 'Sheets: {n}',
      sheet: 'Sheet {n}',
      openSheetTitle: 'Bring sheet {n} back to the typewriter for editing',
      deleteSheetTitle: 'Delete sheet {n}',
      confirmDelSheet: 'Delete sheet {n}?',
      confirmDelSheetText: 'The sheet and its text will be removed from the project. This cannot be undone.',
      confirmDelProject: 'Delete project "{name}"?\nText and sheets will be deleted.',
      coverBtn: 'Project settings',
      deleteBtn: 'Delete',
      deleteProjectTitle: 'Delete project',
      openProjectTitle: 'Open project',
      projectMeta: 'sheets: {s} · chars: {c}',
      untitled: 'Untitled',
      newProject: 'New project',
      editProject: 'Project settings',
      createBtn: 'Create',
      saveBtn: 'Save',
      syncNowTxt: 'Syncing…',
      syncDone: 'Synced: {d}',
      syncError: 'Error: {e}',
      syncNever: 'Not synced yet',
      syncNotConfiguredApp: 'Sync is not configured — projects are stored on this device only.',
      syncNotConfiguredBrowser: 'External sync is not configured.',
      syncWrongCode: 'invalid access code',
      syncUnavailable: 'server unavailable',
      syncHintApp: 'Sync server (VPS or a PC on the network) — to access projects from any device:',
      syncHintPc: 'Cloud server (VPS) — sync from anywhere. Leave empty if this computer is enough:',
      timerDone: 'Done!',
      timerPause: 'Pause',
      timerResume: 'Resume',
      railToggleHide: 'Hide sheets panel',
      railToggleShow: 'Show sheets panel',
      soundOnTxt: 'Sound: on',
      soundOffTxt: 'Sound: off',
      langName: 'English',
      updateStatusBase: 'Version {v}',
      updateStatusChecking: 'Version {v} · Checking…',
      updateStatusLatest: 'Version {v} · You have the latest version',
      updateStatusAvailable: 'Version {v} · Version {new} is available',
      updateStatusError: 'Version {v} · Could not check for updates',
      updateCheckBtn: 'Check for updates',
      updateCheckingBtn: 'Checking…',
      updateModalKicker: 'Update from repository',
      updateModalTitle: 'New version available',
      updateModalText: 'Version {v} has been published in the repository. Download the update and install it over the current version — your projects and settings will be preserved.',
      updateFileInfo: 'File: {name} · {size}',
      updateFilePage: 'The GitHub release page will open.',
      updateLater: 'Later',
      updateDownload: 'Download',
      updateSizeMb: 'MB',
    },
  };

  function t(key, vars) {
    let s = (I18N[lang] && I18N[lang][key]) || I18N.ru[key] || key;
    if (vars) {
      for (const k of Object.keys(vars)) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
    }
    return s;
  }

  // Английские переводы статических надписей интерфейса (по исходному русскому тексту)
  const EN_STATIC = {
    'ЛИСТЫ': 'SHEETS',
    'Пока пусто.': 'Empty for now.',
    'Готовые листы появятся здесь — клик по листу вернёт его в машинку для правки.': 'Finished sheets appear here — click a sheet to bring it back to the typewriter for editing.',
    'Перетащите лист сюда,': 'Drag a sheet here',
    'чтобы удалить': 'to delete it',
    'Скачать PDF': 'Download PDF',
    'МАНУСКРИПТ · МОДЕЛЬ П': 'MANUSCRIPT · MODEL P',
    'МАНУСКРИПТ': 'MANUSCRIPT',
    'Печатай на клавиатуре': 'Type on your keyboard',
    'Ctrl+Enter — вытащить лист': 'Ctrl+Enter — pull the sheet',
    'Вытащить лист': 'Pull sheet',
    '← Проекты': '← Projects',
    'Таймер': 'Timer',
    '5 мин': '5 min', '15 мин': '15 min', '25 мин': '25 min', '45 мин': '45 min',
    'мин': 'min',
    'Старт': 'Start',
    'Пауза': 'Pause',
    'Сброс': 'Reset',
    'Шрифт': 'Font',
    'Линейка': 'Ruler',
    'Настройки печати': 'Print settings',
    'Оформление листа': 'Sheet style',
    'Дизайн': 'Design',
    'Звук: вкл': 'Sound: on',
    'Закрыть': 'Close',
    'Системный моно': 'System mono',
    'Размер': 'Size',
    'Мельче': 'Smaller',
    'Обычный': 'Normal',
    'Крупнее': 'Larger',
    'Начертание': 'Weight',
    'Обычное': 'Regular',
    'Жирное': 'Bold',
    'Чернила': 'Ink',
    'Неровность печати (дрожание литер)': 'Typewriter emulation mode',
    'Режим эмуляции печатной машинки': 'Typewriter emulation mode',
    'Проверка орфографии (RU / EN)': 'Spell check (RU / EN)',
    'Сбросить шрифт': 'Reset font',
    'Шрифт и линейка сохраняются в каждом проекте отдельно.': 'Font and ruler settings are saved per project.',
    'Шаблон задаётся при создании проекта и не меняется.': 'The template is chosen when creating the project and cannot be changed.',
    'Показывать линейку': 'Show ruled lines',
    'Тип': 'Type',
    'Клетка': 'Grid',
    'Точки': 'Dots',
    'Шаг': 'Spacing',
    'Чаще (2 на строку)': 'Denser (2 per line)',
    'По строкам': 'Per line',
    'Через строку': 'Every other line',
    'Цвет': 'Color',
    'Яркость': 'Brightness',
    'Толщина': 'Thickness',
    'Тонкая': 'Thin',
    'Средняя': 'Medium',
    'Жирная': 'Thick',
    'Линия поля слева': 'Left margin line',
    'Сбросить линейку': 'Reset ruler',
    'Варианты оформления сцены и бумаги. Шрифт, линейка и пометки остаются вашими.': 'Scene and paper design options. Font, ruler and pins stay as you set them.',
    'Проекты': 'Projects',
    'Синхронизация': 'Sync',
    '+ Новый проект': '+ New project',
    'Проектов пока нет.': 'No projects yet.',
    'Заведите первый — и машинка готова печатать.': 'Create your first one and the typewriter is ready to type.',
    'Создать проект': 'Create project',
    'Новый проект': 'New project',
    'Статус': 'Status',
    'Новый': 'New',
    'В работе': 'In progress',
    'На паузе': 'On hold',
    'Закончен': 'Finished',
    'Шаблон': 'Template',
    'Книга': 'Book',
    'Сценарий': 'Screenplay',
    'Заметка': 'Note',
    'Стихи': 'Poetry',
    'Свободный': 'Free',
    'Загрузить обложку': 'Upload cover',
    'Убрать фото': 'Remove photo',
    'Название': 'Title',
    'Обложку можно загрузить свою или выбрать готовый фон. Она попадёт и в PDF.': 'Upload your own cover or pick a preset background. It will also be included in the PDF.',
    'Отмена': 'Cancel',
    'Создать': 'Create',
    'Этот компьютер хранит проекты локально. Чтобы подключить планшет по Wi‑Fi, введите на нём:': 'This computer stores projects locally. To connect a tablet over Wi‑Fi, enter on it:',
    'Адрес': 'Address',
    'Код': 'Code',
    'Сервер синхронизации (VPS или ПК в сети) — чтобы проекты были доступны с любого устройства:': 'Sync server (VPS or a PC on the network) — to make projects available from any device:',
    'Адрес сервера': 'Server address',
    'Код доступа': 'Access code',
    'Отключить': 'Disable',
    'Сохранить и синхронизировать': 'Save and sync',
    'Удалить лист?': 'Delete sheet?',
    'Лист будет удалён из проекта. Это действие нельзя отменить.': 'The sheet will be deleted from the project. This cannot be undone.',
    'Удалить': 'Delete',
    'Настройки приложения': 'App settings',
    'Настройки': 'Settings',
    'Язык интерфейса': 'Language',
    'Освещение': 'Lighting',
    'Яркость света': 'Light intensity',
    'Звук печати и колокольчика': 'Typing and bell sounds',
    'Обновления': 'Updates',
    'Проверить обновления': 'Check for updates',
    'Обновление из репозитория': 'Update from repository',
    'Доступна новая версия': 'New version available',
    'Позже': 'Later',
    'Скачать': 'Download',
    'Готово': 'Done',
    // атрибуты
    'Напечатанные листы': 'Printed sheets',
    'Удалить лист': 'Delete sheet',
    'Пометки на полях': 'Margin pins',
    'Важно — восклицательный знак': 'Important — exclamation mark',
    'Вопрос — вопросительный знак': 'Question — question mark',
    'Ключевое — звёздочка': 'Key point — star',
    'Готово — галочка': 'Done — check mark',
    'Нравится — сердечко': 'Like — heart',
    'Срочно — флажок': 'Urgent — flag',
    'Идея — молния': 'Idea — lightning',
    'Настроение — смайлик': 'Mood — smiley',
    'Вытащить лист (Ctrl+Enter)': 'Pull sheet (Ctrl+Enter)',
    'К списку проектов': 'Back to projects',
    'Текущее время': 'Current time',
    'Оформление листа': 'Sheet style',
    'Чёрно-синие': 'Blue-black',
    'Чёрные': 'Black',
    'Синие': 'Blue',
    'Сепия': 'Sepia',
    'Красные': 'Red',
    'Зелёные': 'Green',
    'Свой цвет': 'Custom color',
    'Синий': 'Blue',
    'Серый': 'Gray',
    'Зелёный': 'Green',
    'Красный': 'Red',
    'Сиреневый': 'Lilac',
    'Бумага': 'Paper',
    'Чернила': 'Ink',
    'Крафт': 'Kraft',
    'Чертёж': 'Blueprint',
    'Хаки': 'Khaki',
    'Например, «Роман»': 'For example, "Novel"',
    'Поле ввода': 'Input field',
    'Синхронизация между устройствами': 'Sync between devices',
    'Настройки приложения': 'App settings',
    'Вставить лист': 'Insert sheet',
  };

  let staticRecords = null;
  function collectStaticRecords() {
    const recs = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      const parent = n.parentElement;
      if (!parent) continue;
      if (parent.closest('script, style, #typed')) continue;
      const raw = n.nodeValue;
      const key = raw.trim();
      if (!key || !/[А-Яа-яЁё]/.test(key)) continue;
      recs.push({ node: n, original: raw, key, lead: raw.match(/^\s*/)[0], trail: raw.match(/\s*$/)[0] });
    }
    const attrRecs = [];
    document.querySelectorAll('[title],[placeholder],[aria-label]').forEach((el) => {
      ['title', 'placeholder', 'aria-label'].forEach((attr) => {
        const v = el.getAttribute(attr);
        if (v && /[А-Яа-яЁё]/.test(v)) attrRecs.push({ el, attr, original: v });
      });
    });
    staticRecords = { recs, attrRecs };
  }

  function applyStaticTranslations() {
    if (!staticRecords) collectStaticRecords();
    for (const rec of staticRecords.recs) {
      const tr = lang === 'en' ? EN_STATIC[rec.key] : null;
      rec.node.nodeValue = tr != null ? rec.lead + tr + rec.trail : rec.original;
    }
    for (const ar of staticRecords.attrRecs) {
      const tr = lang === 'en' ? EN_STATIC[ar.original.trim()] : null;
      ar.el.setAttribute(ar.attr, tr != null ? tr : ar.original);
    }
    document.documentElement.lang = lang;
    document.title = t('appTitle');
  }

  /* ---------- симуляция освещения ---------- */

  const LIGHT_KEY = 'typewriter.lighting.v1';
  const LIGHT_MODES = {
    off: { ru: 'Выкл', en: 'Off' },
    day: { ru: 'Дневной свет', en: 'Daylight' },
    lamp: { ru: 'Лампа', en: 'Desk lamp' },
    night: { ru: 'Ночник', en: 'Night light' },
  };
  const LIGHT_DEFAULTS = { mode: 'off', intensity: 0.7 };

  function loadLightCfg() {
    try {
      const raw = JSON.parse(storeGet(LIGHT_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        const mode = ['off', 'day', 'lamp', 'night'].includes(raw.mode) ? raw.mode : 'off';
        let intensity = Number(raw.intensity);
        if (!isFinite(intensity)) intensity = 0.7;
        intensity = Math.max(0.1, Math.min(1, intensity));
        return { mode, intensity };
      }
    } catch (e) {}
    return Object.assign({}, LIGHT_DEFAULTS);
  }
  let lightCfg = loadLightCfg();
  function saveLightCfg() {
    storeSet(LIGHT_KEY, JSON.stringify(lightCfg));
    scheduleAppSettingsSave();
  }

  // Серверное сохранение настроек приложения (локальный сервер ПК/веба),
  // чтобы тема и остальные настройки не сбрасывались даже если localStorage очищен.
  let appSettingsTimer = 0;
  function scheduleAppSettingsSave() {
    if (typeof API_BASE === 'undefined' || API_BASE === null) return;
    if (appSettingsTimer) clearTimeout(appSettingsTimer);
    appSettingsTimer = setTimeout(() => {
      appSettingsTimer = 0;
      if (API_BASE === null) return;
      const payload = {
        theme: themeId,
        lang: lang,
        light: lightCfg,
        sound: !!soundOn,
        railCollapsed: !!railCollapsed,
      };
      fetchJsonWithTimeout(API_BASE + '/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, 2500).catch(() => {});
    }, 200);
  }

  function applyServerSettings(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.theme === 'string' && THEMES[raw.theme]) {
      themeId = raw.theme;
      storeSet(THEME_KEY, themeId);
    }
    if (raw.lang === 'ru' || raw.lang === 'en') {
      lang = raw.lang;
      storeSet(LANG_KEY, lang);
    }
    if (raw.light && typeof raw.light === 'object') {
      const mode = ['off', 'day', 'lamp', 'night'].includes(raw.light.mode) ? raw.light.mode : 'off';
      const n = Number(raw.light.intensity);
      const intensity = isFinite(n) ? Math.max(0.1, Math.min(1, n)) : 0.7;
      lightCfg = { mode: mode, intensity: intensity };
      storeSet(LIGHT_KEY, JSON.stringify(lightCfg));
    }
    if (typeof raw.sound === 'boolean') {
      soundOn = raw.sound;
      storeSet(SOUND_KEY, soundOn ? '1' : '0');
    }
    if (typeof raw.railCollapsed === 'boolean') {
      railCollapsed = raw.railCollapsed;
      storeSet(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0');
    }
  }

  async function loadServerSettings() {
    if (typeof API_BASE === 'undefined' || API_BASE === null) return;
    try {
      const data = await fetchJsonWithTimeout(API_BASE + '/api/settings', {}, 1500);
      applyServerSettings(data);
    } catch (e) {}
  }

  let projects = [];
  let activeProject = null;
  let hubVisible = true;
  let saveTimer = 0;
  let editingId = null;
  let dlgCover = { type: 'preset', preset: 'paper', image: '' };
let dlgStatus = 'new';
let dlgTemplate = 'free';

  /* ============================================================
     РАЗБИВКА ТЕКСТА НА СТРОКИ И СТРАНИЦЫ
     ============================================================ */

  function layoutText(text, cols, rows, indentChars) {
    const firstIndent = Math.max(0, Math.min(cols - 4, Math.round(Number(indentChars) || 0)));
    const lines = [];
    let i = 0;
    const n = text.length;

    while (true) {
      const lineStart = i;
      const nl = text.indexOf('\n', i);
      const paraEnd = nl === -1 ? n : nl;

      if (lineStart === paraEnd) {
        lines.push({ start: lineStart, end: paraEnd, text: '', indent: 0 });
      } else {
        let pos = lineStart;
        while (pos < paraEnd) {
          const ind = pos === lineStart ? firstIndent : 0;
          const avail = Math.max(1, cols - ind);
          const remaining = paraEnd - pos;
          if (remaining <= avail) {
            lines.push({ start: pos, end: paraEnd, text: text.slice(pos, paraEnd), indent: ind });
            pos = paraEnd;
            break;
          }
          let breakAt = -1;
          const maxK = Math.min(paraEnd - 1, pos + avail);
          for (let k = maxK; k > pos; k--) {
            if (text[k] === ' ') { breakAt = k; break; }
          }
          if (breakAt > pos) {
            lines.push({ start: pos, end: breakAt, text: text.slice(pos, breakAt), indent: ind });
            pos = breakAt + 1;
          } else {
            const end = pos + avail;
            lines.push({ start: pos, end, text: text.slice(pos, end), indent: ind });
            pos = end;
          }
        }
      }

      if (nl === -1) break;
      i = nl + 1;
    }

    const pages = [];
    for (let k = 0; k < lines.length; k += rows) {
      pages.push(lines.slice(k, k + rows));
    }
    if (pages.length === 0) pages.push([]);
    return { lines, pages };
  }

  function locateCursor(lay, idx) {
    const lines = lay.lines;
    let li = 0;
    for (let k = 0; k < lines.length; k++) {
      const L = lines[k];
      if (idx >= L.start && idx <= L.end) { li = k; break; }
      if (idx > L.end) li = k;
    }
    const L = lines[li];
    const col = Math.max(0, Math.min(L.text.length, idx - L.start));
    return { li, col };
  }

  /* ============================================================
     ГЕОМЕТРИЯ ЛИСТА
     ============================================================ */

  // Лист — настоящий A4 (210×297, портретный): пропорция 1 : 1.4142.
  // Крупный: 74% ширины сцены; по мере набора поднимается снизу вверх.
  function computeGeometry(pw) {
    mctx.font = fontCss(100);
    const ratio = (mctx.measureText('М').width / 100) || 0.6;
    const padL = pw * layoutCfg.padLeft;
    const padR = pw * layoutCfg.padRight;
    const padX = padL; // левое поле — для пометок на полях и линии поля
    const contentW = pw - padL - padR;
    const ph = pw * A4_RATIO;
    // базовый кегль соответствует 52 символам в строке; «размер» меняет кегль, колонки и строки
    const fs = (contentW / (BASE_COLS * ratio)) * fontCfg.scale;
    const cols = Math.max(18, Math.floor(contentW / (fs * ratio) + 1e-6));
    const cw = contentW / cols;
    const lh = fs * layoutCfg.lineHeight;
    const padTop = pw * layoutCfg.padTop;
    const padBotTarget = pw * layoutCfg.padBottom;
    const rows = Math.max(6, Math.floor((ph - padTop - padBotTarget) / lh + 1e-6));
    const padBot = Math.max(pw * 0.02, ph - padTop - rows * lh);
    return { pw, ph, padX, padL, padR, padTop, padBot, fs, lh, cw, cols, rows, ratio };
  }

  // «Стабильная» высота сцены: экранная клавиатура на планшете уменьшает окно по высоте,
  // но лист и шрифт не должны из-за этого мельчать — меняем только положение машинки/листа.
  let stageStableW = 0;
  let stageStableH = 0;

  function resize() {
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    if (!sw || !sh) return;

    const isAppView = /[?&]app=1\b/.test(location.search);
    if (!stageStableW || sw !== stageStableW) {
      stageStableW = sw;
      stageStableH = sh;
    } else if (sh > stageStableH * 1.15) {
      // заметное увеличение высоты (например, поворот) — обновляем;
      // мелкие изменения (сворачивание панели листов) размер листа не меняют
      stageStableH = sh;
    }
    // в Android-приложении ширину/кегль листа считаем по стабильной высоте без клавиатуры;
    // в браузере — как раньше, по текущей высоте окна
    const layoutH = isAppView ? stageStableH : sh;

    const barH = Math.round(Math.max(54, Math.min(86, sh * 0.078)));
    const slot = sh - barH;
    const topLimit = 8;
    const barHForWidth = Math.round(Math.max(54, Math.min(86, layoutH * 0.078)));
    const visibleH = Math.max(120, layoutH - barHForWidth - topLimit);

    // крупный портретный A4: шире, чем помещается по высоте, поэтому высокий лист
    // по мере набора поднимается снизу и верхние строки уходят за край экрана
    // на узком телефоне в портрете лист занимает почти всю ширину экрана
    const sheetRatio = (sw < 560 && sh > sw) ? 0.92 : 0.74;
    const pw = Math.max(220, Math.min(sw * sheetRatio, visibleH * 1.45 / A4_RATIO, 1000));
    const g = computeGeometry(pw);

    geo = g;
    slotY = slot;
    // строка набора — на K строк выше щели машинки
    caretTop = slot - g.lh * 1.6;

    const st = stage.style;
    st.setProperty('--pw', g.pw.toFixed(2) + 'px');
    st.setProperty('--ph', g.ph.toFixed(2) + 'px');
    st.setProperty('--padx', g.padX.toFixed(2) + 'px');
    st.setProperty('--padl', g.padL.toFixed(2) + 'px');
    st.setProperty('--padr', g.padR.toFixed(2) + 'px');
    st.setProperty('--padtop', g.padTop.toFixed(2) + 'px');
    st.setProperty('--padbot', g.padBot.toFixed(2) + 'px');
    st.setProperty('--fs', g.fs.toFixed(2) + 'px');
    st.setProperty('--lh', g.lh.toFixed(2) + 'px');
    st.setProperty('--cw', g.cw.toFixed(3) + 'px');
    st.setProperty('--cols', String(g.cols));
    st.setProperty('--rows', String(g.rows));
    st.setProperty('--barh', barH + 'px');

    applyPaperStyle();
    render({ noAnim: true, silent: true });
  }

  /* ============================================================
     ОТРИСОВКА
     ============================================================ */

  function hash(n) {
    let x = Math.imul((n + 1) | 0, 2654435761) >>> 0;
    x ^= x >>> 15;
    x = Math.imul(x, 2246822519) >>> 0;
    x ^= x >>> 13;
    return (x >>> 0) / 4294967296;
  }

  function flyOutSheet() {
    const ghost = sheet.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.classList.remove('strike');
    ghost.classList.add('ghost');
    ghost.style.transform = sheet.style.transform || 'translate(-50%, 0px)';
    stage.appendChild(ghost);
    void ghost.offsetWidth;
    ghost.classList.add('fly-out');
    setTimeout(() => ghost.remove(), 560);
  }

  /* ============================================================
     ПОМЕТКИ НА ПОЛЯХ (ПИНЫ/СТИКЕРЫ)
     ============================================================ */

  // Сопоставляет пометки (по символьному якорю) со строками переданного листа
  function resolveNotesForLines(notes, lines, rows) {
    const out = [];
    if (!Array.isArray(notes) || !Array.isArray(lines) || !lines.length) return out;
    const nLines = Math.min(lines.length, rows);
    const firstStart = lines[0].start;
    const lastEnd = lines[nLines - 1].end;
    for (const note of notes) {
      if (!note) continue;
      const a = Number(note.anchor);
      if (!isFinite(a)) continue;
      // пометка относится только к своему листу: якорь вне диапазона строк — пропускаем
      if (a < firstStart || a > lastEnd) continue;
      let row = -1;
      for (let r = 0; r < nLines; r++) {
        if (a >= lines[r].start && a <= lines[r].end) { row = r; break; }
      }
      if (row < 0) {
        for (let r = 0; r < nLines; r++) {
          if (lines[r].start <= a) row = r; else break;
        }
      }
      if (row < 0) continue;
      out.push({ row, type: PIN_TYPES.includes(note.type) ? note.type : 'pin', id: note.id });
    }
    return out;
  }

  // Раскладка пометок на листе: несколько на одной строке разводятся по горизонтали
  function pinPositions(resolved, size, baseX, minX, maxX) {
    const counts = {};
    for (const n of resolved) counts[n.row] = (counts[n.row] || 0) + 1;
    const seen = {};
    return resolved.map((n) => {
      const idx = seen[n.row] || 0;
      seen[n.row] = idx + 1;
      const off = (idx - (counts[n.row] - 1) / 2) * size * 0.95;
      let x = baseX + off;
      x = Math.max(minX, Math.min(maxX, x));
      return Object.assign({ x }, n);
    });
  }

  function renderSheetPins(newLayout, rows) {
    if (!pinsLayer) return;
    pinsLayer.innerHTML = '';
    const pg = activePage();
    if (!pg || !Array.isArray(pg.notes) || !pg.notes.length) return;
    const pageLines = newLayout.lines || [];
    const resolved = resolveNotesForLines(pg.notes, pageLines, rows);
    if (!resolved.length) return;
    const size = geo.fs * 0.95;
    const baseX = geo.padX * 0.42;
    const minX = size / 2 + 3;
    const maxX = Math.max(minX, geo.padX - geo.fs * 0.45 - size / 2 - 2);
    const placed = pinPositions(resolved, size, baseX, minX, maxX);
    for (const p of placed) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pin sheet-pin pin-type-' + p.type;
      b.textContent = PIN_SYMBOLS[p.type] || '!';
      b.title = 'Убрать пометку';
      b.setAttribute('aria-label', 'Убрать пометку');
      b.dataset.noteId = p.id;
      b.style.left = p.x.toFixed(2) + 'px';
      b.style.top = (geo.padTop + (p.row + 0.5) * geo.lh).toFixed(2) + 'px';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        removeNote(p.id);
      });
      pinsLayer.appendChild(b);
    }
  }

  function removeNote(id) {
    const pg = activePage();
    if (!pg || !Array.isArray(pg.notes)) return;
    const before = pg.notes.length;
    pg.notes = pg.notes.filter((n) => n.id !== id);
    if (pg.notes.length === before) return;
    activeProject.updatedAt = Date.now();
    scheduleSave();
    render({ noAnim: true, silent: true });
    playClick(0.45, 1.45);
  }

  function addNoteAtRow(type, row) {
    if (!activeProject || !layout || !geo) return;
    if (!PIN_TYPES.includes(type)) return;
    const pg = activePage();
    if (!pg) return;
    if (!Array.isArray(pg.notes)) pg.notes = [];
    const pageLines = layout.lines || [];
    if (!pageLines.length) return;
    const r = Math.max(0, Math.min(pageLines.length - 1, row));
    const anchor = pageLines[r].start;
    const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    pg.notes.push({ id, type, anchor });
    activeProject.updatedAt = Date.now();
    scheduleSave();
    ensureAudio();
    playClick(0.5, 1.55);
    render({ noAnim: true, silent: true });
  }

  // Перетаскивание стикера из палитры на поле слева от строки
  const pinPalette = $('pinPalette');
  let pinDrag = null;

  function pinRowAtPoint(x, y) {
    if (!geo || !sheet || !layout || curPage < 0) return -1;
    if (y > slotY + 6) return -1;
    const rect = sheet.getBoundingClientRect();
    if (x < rect.left - 26 || x > rect.right + 26) return -1;
    if (y < rect.top || y > rect.bottom) return -1;
    const pageLines = layout.lines || [];
    if (!pageLines.length) return -1;
    const maxRow = pageLines.length - 1;
    let row = Math.floor((y - rect.top - geo.padTop) / geo.lh);
    row = Math.max(0, Math.min(maxRow, row));
    if (y < rect.top + geo.padTop - geo.lh * 0.6) return -1;
    return row;
  }

  function updatePinPreview(d) {
    if (!d) return;
    if (d.row < 0) {
      if (d.preview) { d.preview.remove(); d.preview = null; }
      return;
    }
    if (!d.preview) {
      const el = document.createElement('div');
      el.className = 'pin sheet-pin drop-preview pin-type-' + d.type;
      el.textContent = PIN_SYMBOLS[d.type] || '!';
      pinsLayer.appendChild(el);
      d.preview = el;
    }
    const size = geo.fs * 0.95;
    const baseX = geo.padX * 0.42;
    const minX = size / 2 + 3;
    const maxX = Math.max(minX, geo.padX - geo.fs * 0.45 - size / 2 - 2);
    const x = Math.max(minX, Math.min(maxX, baseX));
    d.preview.style.left = x.toFixed(2) + 'px';
    d.preview.style.top = (geo.padTop + (d.row + 0.5) * geo.lh).toFixed(2) + 'px';
  }

  function cleanupPinDrag() {
    const d = pinDrag;
    if (!d) return;
    if (d.ghost) d.ghost.remove();
    if (d.preview) d.preview.remove();
    document.body.classList.remove('dragging-pin');
    window.removeEventListener('pointermove', onPinDragMove);
    window.removeEventListener('pointerup', onPinDragEnd);
    window.removeEventListener('pointercancel', onPinDragCancel);
    pinDrag = null;
  }

  function startPinDrag(e, type) {
    if (e.button != null && e.button !== 0) return;
    if (pinDrag) return;
    closePanel();
    pinDrag = {
      type,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      ghost: null,
      preview: null,
      row: -1,
    };
    window.addEventListener('pointermove', onPinDragMove, { passive: false });
    window.addEventListener('pointerup', onPinDragEnd);
    window.addEventListener('pointercancel', onPinDragCancel);
    e.preventDefault();
  }

  function onPinDragMove(e) {
    const d = pinDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.dragging) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
      d.dragging = true;
      const g = document.createElement('div');
      g.className = 'pin pin-ghost pin-type-' + d.type;
      g.textContent = PIN_SYMBOLS[d.type] || '!';
      document.body.appendChild(g);
      d.ghost = g;
    }
    d.ghost.style.left = e.clientX + 'px';
    d.ghost.style.top = e.clientY + 'px';
    const row = pinRowAtPoint(e.clientX, e.clientY);
    if (row !== d.row) {
      d.row = row;
      updatePinPreview(d);
    }
    e.preventDefault();
  }

  function onPinDragEnd(e) {
    const d = pinDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    const wasDragged = d.dragging;
    const row = d.row >= 0 ? d.row : pinRowAtPoint(e.clientX, e.clientY);
    const type = d.type;
    cleanupPinDrag();
    if (wasDragged && row >= 0) {
      suppressThumbClickUntil = performance.now() + 400;
      addNoteAtRow(type, row);
    }
  }

  function onPinDragCancel(e) {
    const d = pinDrag;
    if (!d || (e && e.pointerId !== d.pointerId)) return;
    cleanupPinDrag();
  }

  if (pinPalette) {
    pinPalette.querySelectorAll('.pin-chip').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => startPinDrag(e, btn.dataset.type));
    });
  }

  /* ============================================================
     ПРОВЕРКА ОРФОГРАФИИ (RU / EN, Hunspell-словари, офлайн)
     ============================================================ */

  const SPELL_WORD_RE = /[A-Za-zА-Яа-яЁё]+(?:['’-][A-Za-zА-Яа-яЁё]+)*/g;
  let misspelledSet = new Set();
  let spellTimer = 0;
  const spellState = { ru: null, en: null, loading: null, failed: false };
  const spellPopupEl = $('spellPopup');
  let spellPopup = null;

  function loadSpellScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('spell: ' + src));
      document.head.appendChild(s);
    });
  }

  function ensureSpell() {
    if (spellState.ru || spellState.en || spellState.failed) return spellState.loading || Promise.resolve();
    if (spellState.loading) return spellState.loading;
    spellState.loading = (async () => {
      try {
        if (!window.nspell) await loadSpellScript('spell/nspell.js');
        if (!window.MASHINKA_DICT_EN) await loadSpellScript('spell/dict-en.js');
        if (!window.MASHINKA_DICT_RU) await loadSpellScript('spell/dict-ru.js');
        if (window.nspell) {
          if (window.MASHINKA_DICT_EN && !spellState.en) {
            spellState.en = window.nspell(window.MASHINKA_DICT_EN.aff, window.MASHINKA_DICT_EN.dic);
          }
          if (window.MASHINKA_DICT_RU && !spellState.ru) {
            spellState.ru = window.nspell(window.MASHINKA_DICT_RU.aff, window.MASHINKA_DICT_RU.dic);
          }
        }
      } catch (e) {
        spellState.failed = true;
        console.warn('Проверка орфографии недоступна:', e && e.message ? e.message : e);
      }
      spellState.loading = null;
      scheduleSpellCheck(30);
    })();
    return spellState.loading;
  }

  function clearSpellMarks() {
    misspelledSet = new Set();
    const spans = typedEl.getElementsByClassName('ch');
    for (let i = 0; i < spans.length; i++) spans[i].classList.remove('spell');
  }

  function applySpellMarks() {
    const spans = typedEl.getElementsByClassName('ch');
    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i];
      const gi = sp._gi;
      if (gi === undefined) continue;
      if (misspelledSet.has(gi)) sp.classList.add('spell');
      else sp.classList.remove('spell');
    }
  }

  function runSpellCheck() {
    spellTimer = 0;
    if (!fontCfg.spell || !layout || !geo || hubVisible) {
      clearSpellMarks();
      return;
    }
    if (!spellState.ru && !spellState.en) {
      ensureSpell();
      return;
    }
    const next = new Set();
    const endLine = Math.min(layout.lines.length, geo.rows);
    for (let li = 0; li < endLine; li++) {
      const L = layout.lines[li];
      if (!L || !L.text) continue;
      SPELL_WORD_RE.lastIndex = 0;
      let m;
      while ((m = SPELL_WORD_RE.exec(L.text))) {
        const word = m[0];
        const hasCyr = /[А-Яа-яЁё]/.test(word);
        const hasLat = /[A-Za-z]/.test(word);
        if (hasCyr === hasLat) continue;
        const checker = hasCyr ? spellState.ru : spellState.en;
        if (!checker) continue;
        if (checker.correct(word)) continue;
        const base = L.start + m.index;
        for (let k = 0; k < word.length; k++) next.add(base + k);
      }
    }
    misspelledSet = next;
    applySpellMarks();
  }

  function scheduleSpellCheck(delay) {
    if (spellTimer) clearTimeout(spellTimer);
    spellTimer = setTimeout(runSpellCheck, delay == null ? 180 : delay);
  }

  function closeSpellPopup() {
    if (!spellPopupEl) return;
    spellPopupEl.classList.remove('open');
    spellPopupEl.setAttribute('aria-hidden', 'true');
    spellPopupEl.innerHTML = '';
    spellPopup = null;
  }

  function replaceSpellWord(from, to, word) {
    ta.focus({ preventScroll: true });
    const v = ta.value;
    if (from < 0 || to > v.length || from >= to) return;
    ta.setRangeText(word, from, to, 'end');
    processChange(false);
    closeSpellPopup();
  }

  function openSpellPopupAt(word, from, to, x, y) {
    if (!spellPopupEl) return;
    const hasCyr = /[А-Яа-яЁё]/.test(word);
    const checker = hasCyr ? spellState.ru : spellState.en;
    if (!checker) return;
    let suggestions = [];
    try { suggestions = checker.suggest(word).slice(0, 7); } catch (e) { suggestions = []; }
    spellPopupEl.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'spell-head';
    head.textContent = word;
    spellPopupEl.appendChild(head);
    if (suggestions.length) {
      for (const s of suggestions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'spell-opt';
        b.textContent = s;
        b.addEventListener('click', () => replaceSpellWord(from, to, s));
        spellPopupEl.appendChild(b);
      }
    } else {
      const none = document.createElement('div');
      none.className = 'spell-empty';
      none.textContent = 'Нет вариантов';
      spellPopupEl.appendChild(none);
    }
    spellPopupEl.classList.add('open');
    spellPopupEl.setAttribute('aria-hidden', 'false');
    spellPopup = { word: word, from: from, to: to };
    const r = spellPopupEl.getBoundingClientRect();
    let left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x - r.width / 2));
    let top = y + 16;
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, y - r.height - 16);
    spellPopupEl.style.left = left + 'px';
    spellPopupEl.style.top = top + 'px';
  }

  document.addEventListener('pointerdown', (e) => {
    if (!spellPopupEl || !spellPopupEl.classList.contains('open')) return;
    if (!spellPopupEl.contains(e.target)) closeSpellPopup();
  }, true);

  function showSpellPopupForWord(sp, x, y) {
    if (!sp || sp._gi == null || !ta.value.slice(sp._gi, sp._gi + 1)) return;
    const range = wordRangeAt(sp._gi);
    if (range.end <= range.start) return;
    const word = ta.value.slice(range.start, range.end);
    openSpellPopupAt(word, range.start, range.end, x, y);
  }

  typedEl.addEventListener('contextmenu', (e) => {
    const sp = e.target.closest('.ch.spell');
    if (!sp) return;
    e.preventDefault();
    showSpellPopupForWord(sp, e.clientX, e.clientY);
  });

  // Тап по подчёркнутому слову (планшет/телефон) — показать варианты замены
  typedEl.addEventListener('click', (e) => {
    const sp = e.target.closest('.ch.spell');
    if (!sp) return;
    if (ta.selectionStart !== ta.selectionEnd) return;
    const r = sp.getBoundingClientRect();
    showSpellPopupForWord(sp, r.left + r.width / 2, r.bottom);
  });

  function render(opts = {}) {
    if (!geo) return;

    const hasSheet = curPage >= 0 && !!activePage();
    if (!hasSheet) ta.value = '';
    const text = hasSheet ? ta.value : '';
    const cur = ta.selectionStart == null ? text.length : ta.selectionStart;
    const rawSelA = ta.selectionStart == null ? 0 : ta.selectionStart;
    const rawSelB = ta.selectionEnd == null ? rawSelA : ta.selectionEnd;
    const selFrom = Math.min(rawSelA, rawSelB);
    const selTo = Math.max(rawSelA, rawSelB);
    const rowsPerPage = geo.rows;
    const newLayout = layoutText(text, geo.cols, rowsPerPage, layoutCfg.indent);
    const loc = locateCursor(newLayout, cur);
    const curLineObj = newLayout.lines[loc.li];
    const curIndent = curLineObj ? (curLineObj.indent || 0) : 0;
    const r = loc.li % rowsPerPage;

    const oldRow = curLine % rowsPerPage;
    const ff = (opts.freshFrom != null) ? opts.freshFrom : -1;
    const ft = (opts.freshTo != null) ? opts.freshTo : -1;
    const stagger = ff >= 0 && (ft - ff) > 1;

    if (opts.live && hasSheet && r > oldRow) {
      playLineFeed();
      playBell(0.6);
    }

    layout = newLayout;

    // Строки текущего листа: каждый символ — отдельная «литера»
    const pageLines = newLayout.lines || [];
    const frag = document.createDocumentFragment();
    for (const L of pageLines) {
      const ln = document.createElement('div');
      ln.className = 'ln';
      if (L.indent) ln.style.paddingLeft = (L.indent * geo.cw).toFixed(2) + 'px';
      const t = L.text;
      for (let k = 0; k < t.length; k++) {
        const ch = t[k];
        const gi = L.start + k;
        const sp = document.createElement('span');
        sp.className = 'ch';
        sp.textContent = ch;
        sp._gi = gi;
        if (misspelledSet.has(gi)) sp.classList.add('spell');
        if (ch !== ' ' && fontCfg.rough) {
          const rnd = hash(gi);
          const rnd2 = hash(gi * 31 + 7);
          const rnd3 = hash(gi * 17 + 3);
          const rnd4 = hash(gi * 13 + 5);
          // без паттерна: обычная лёгкая дрожь, а редкие «выскочившие» буквы
          // встречаются непредсказуемо — на листе может не быть ни одной, одна или несколько
          const popped = rnd2 > 0.998;
          let dy = (rnd - 0.5) * 1.5;
          if (popped) dy += (rnd3 > 0.5 ? 1 : -1) * (2.4 + rnd4 * 1.8);
          sp.style.setProperty('--dy', dy.toFixed(2) + 'px');
          sp.style.setProperty('--dx', ((rnd3 - 0.5) * (popped ? 2.2 : 0.8)).toFixed(2) + 'px');
          sp.style.setProperty('--rot', ((rnd4 - 0.5) * (popped ? 8.5 : 1.4)).toFixed(2) + 'deg');
          sp.style.setProperty('--inkop', (0.84 + rnd2 * 0.16).toFixed(2));
          if (popped || rnd > 0.86) sp.style.textShadow = '0.7px 0.6px 0.9px rgba(20, 15, 32, 0.45)';
        }
        if (isStruck(gi)) sp.classList.add('struck');
        if (selTo > selFrom && gi >= selFrom && gi < selTo) sp.classList.add('sel');
        if (ff >= 0 && gi >= ff && gi < ft) {
          sp.classList.add('fresh');
          if (stagger) sp.style.animationDelay = Math.min(0.7, (gi - ff) * 0.012).toFixed(3) + 's';
        }
        ln.appendChild(sp);
      }
      frag.appendChild(ln);
    }
    typedEl.replaceChildren(frag);
    renderSheetPins(newLayout, rowsPerPage);

    // Каретка
    const cx = (loc.col + curIndent) * geo.cw;
    const cy = r * geo.lh + (geo.lh - geo.fs * 1.08) / 2;
    caret.style.transform = `translate(${cx.toFixed(2)}px, ${cy.toFixed(2)}px)`;

    // Положение листа: строка с кареткой всегда на одном уровне у слота
    const top = caretTop - geo.padTop - r * geo.lh;
    sheet.style.transform = `translate(-50%, ${top.toFixed(2)}px)`;

    curLine = loc.li;

    stage.classList.toggle('has-text', hasSheet && text.length > 0);
    stage.classList.toggle('no-sheet', !hasSheet);

    updateRail();
    exportAll.disabled = !projectHasAnyText(activeProject);
    scheduleSpellCheck();
  }

  /* ============================================================
     ЛЕВАЯ ПАНЕЛЬ: ПРЕВЬЮ PDF
     ============================================================ */

  function pageHasText(p) {
    return Array.isArray(p) && p.some((L) => L.text.trim() !== '');
  }

  // Весь документ целиком: все листы проекта (для кнопки «Скачать PDF» внизу)
  function exportablePages() {
    if (!activeProject || !Array.isArray(activeProject.pages)) return [];
    if (!projectHasAnyText(activeProject)) return [];
    return activeProject.pages.map((_, i) => i);
  }

  // Какие листы показывать слева: все, кроме того, что сейчас в машинке.
  // Пустые листы тоже остаются в списке — в том числе если уйти редактировать другой лист.
  function sidebarPageIndices() {
    if (!activeProject || !Array.isArray(activeProject.pages)) return [];
    const out = [];
    for (let i = 0; i < activeProject.pages.length; i++) {
      if (i === curPage) continue;
      out.push(i);
    }
    return out;
  }

  let lastRailSig = null;
  let lastRailPages = [];

  function railSignature(pages) {
    if (!activeProject || !Array.isArray(activeProject.pages)) return '';
    return pages.map((i) => i + ':' + ((activeProject.pages[i] && activeProject.pages[i].text) || '')).join('\u0001');
  }

  function updateRail() {
    if (!activeProject || !Array.isArray(activeProject.pages)) {
      thumbsEl.innerHTML = '';
      railCount.textContent = t('sheets', { n: 0 });
      railEmpty.style.display = '';
      lastRailSig = null;
      lastRailPages = [];
      return;
    }
    const pages = sidebarPageIndices();
    const sig = railSignature(pages);
    if (sig !== lastRailSig) {
      const prev = new Set(lastRailPages);
      const arrive = new Set();
      if (lastRailSig !== null) {
        for (const i of pages) if (!prev.has(i)) arrive.add(i);
      }
      rebuildThumbs(pages, arrive);
      lastRailSig = sig;
      lastRailPages = pages;
    }
    const totalWithText = activeProject.pages.filter((pg) => pg && /\S/.test(String(pg.text || ''))).length;
    railCount.textContent = t('sheets', { n: totalWithText });
    railEmpty.style.display = pages.length > 0 ? 'none' : '';
  }

  function refreshThumbsOnly() {
    if (!layout || !geo || !activeProject) return;
    const st = thumbsEl.scrollTop;
    const pages = sidebarPageIndices();
    rebuildThumbs(pages, new Set());
    lastRailSig = railSignature(pages);
    lastRailPages = pages;
    thumbsEl.scrollTop = st;
  }

  function setActivePageState(pageIdx, opts = {}) {
    curPage = pageIdx;
    const pg = activePage();
    const text = pg ? (pg.text || '') : '';
    ta.value = text;
    prevValue = text;
    loadPageStrikes(pg);
    let pos = 0;
    if (pg && geo) {
      const lay = layoutText(text, geo.cols, geo.rows, layoutCfg.indent);
      if (/\S/.test(text)) {
        const maxLi = Math.min(lay.lines.length, geo.rows) - 1;
        let target = lay.lines[Math.max(0, maxLi)];
        for (let k = maxLi; k >= 0; k--) {
          const L = lay.lines[k];
          if (L && L.text.trim() !== '') { target = L; break; }
        }
        pos = Math.max(0, Math.min(text.length, target ? target.end : text.length));
      } else {
        const first = lay.lines[0];
        pos = first ? Math.max(0, Math.min(text.length, first.start)) : 0;
      }
    }
    ta.disabled = false;
    stage.classList.remove('no-sheet');
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(pos, pos);
    curLine = 0;
    lastCompleted = -1;
    if (opts.sound !== false) {
      ensureAudio();
      playPaperRustle(0.85, 0.3);
    }
    render({ noAnim: true, silent: true });
  }

  // Открывает существующий лист из левой панели в машинку для редактирования
  function openPageInMachine(pageIdx) {
    if (!activeProject || !geo) return;
    if (!Array.isArray(activeProject.pages) || pageIdx < 0 || pageIdx >= activeProject.pages.length) return;
    if (pageIdx === curPage) return;
    syncCurrentPageState();
    setActivePageState(pageIdx, { sound: true });
  }

  // Вставляет новый пустой лист в машинку (кнопка «Вставить лист» слева)
  function insertSheet() {
    if (!activeProject || !geo) return;
    if (!Array.isArray(activeProject.pages)) ensureProjectPages(activeProject, computeGeometry(geo.pw));
    syncCurrentPageState();
    activeProject.pages.push(emptyPageObj());
    activeProject.updatedAt = Date.now();
    scheduleSave();
    ensureAudio();
    playPaperRustle(0.75, 0.3);
    setActivePageState(activeProject.pages.length - 1, { sound: false });
  }

  // Вытаскивает текущий лист из машинки в левую панель; следующий лист сам не подтягивается
  function pullSheet() {
    if (!activeProject || !geo) return;
    if (curPage < 0 || !activePage()) return;
    syncCurrentPageState();
    flyOutSheet();
    playSheetOut();
    activeProject.updatedAt = Date.now();
    scheduleSave();
    curPage = -1;
    ta.value = '';
    prevValue = '';
    strikeRanges = [];
    ta.disabled = true;
    ta.blur();
    stage.classList.add('no-sheet');
    curLine = 0;
    lastCompleted = -1;
    layout = null;
    render({ noAnim: true, silent: true });
  }

  function rebuildThumbs(pages, arrive) {
    cancelThumbDrag();
    thumbsEl.innerHTML = '';
    if (!activeProject || !Array.isArray(activeProject.pages)) return;
    for (const i of pages) {
      const pg = activeProject.pages[i] || emptyPageObj();
      const thumb = document.createElement('div');
      thumb.className = 'thumb' + (arrive && arrive.has(i) ? ' arrive' : '');
      thumb.dataset.page = String(i);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'thumb-open';
      openBtn.title = t('openSheetTitle', { n: i + 1 });

      const lay = pageLayoutFor(pg);
      const lines = lay.lines || [];
      const thumbNotes = Array.isArray(pg.notes)
        ? resolveNotesForLines(pg.notes, lines, geo.rows)
        : [];
      const cv = renderPageCanvas(lines, 420, thumbNotes, sanitizeStrikes(pg.strikes));
      openBtn.appendChild(cv);

      const meta = document.createElement('div');
      meta.className = 'meta';
      const label = document.createElement('span');
      label.textContent = t('sheet', { n: i + 1 });
      const editIco = document.createElement('span');
      editIco.className = 'dl';
      editIco.textContent = '✎';
      meta.append(label, editIco);
      openBtn.appendChild(meta);

      openBtn.addEventListener('click', () => {
        if (performance.now() < suppressThumbClickUntil) return;
        openPageInMachine(i);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'thumb-del';
      delBtn.title = t('deleteSheetTitle', { n: i + 1 });
      delBtn.setAttribute('aria-label', t('deleteSheetTitle', { n: i + 1 }));
      delBtn.textContent = '×';
      delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        requestDeletePage(i);
      });

      thumb.append(openBtn, delBtn);
      thumb.addEventListener('pointerdown', (e) => startThumbDrag(e, i, thumb));

      thumbsEl.appendChild(thumb);
    }
    if (arrive && arrive.size > 0) {
      requestAnimationFrame(() => { thumbsEl.scrollTop = thumbsEl.scrollHeight; });
    }
  }

  /* ============================================================
     УДАЛЕНИЕ ЛИСТОВ: КРЕСТИК И ПЕРЕТАСКИВАНИЕ В КОРЗИНУ
     ============================================================ */

  const trashZone = $('trashZone');
  const confirmDialog = $('confirmDialog');
  const confirmTitle = $('confirmTitle');
  const confirmText = $('confirmText');
  const confirmOk = $('confirmOk');
  const confirmCancel = $('confirmCancel');

  let pendingDeleteIdx = -1;
  let suppressThumbClickUntil = 0;
  let thumbDrag = null;

  function requestDeletePage(idx) {
    if (!activeProject || !Array.isArray(activeProject.pages)) return;
    if (idx < 0 || idx >= activeProject.pages.length || idx === curPage) return;
    pendingDeleteIdx = idx;
    confirmTitle.textContent = t('confirmDelSheet', { n: idx + 1 });
    confirmText.textContent = t('confirmDelSheetText');
    confirmDialog.classList.add('open');
    confirmDialog.setAttribute('aria-hidden', 'false');
  }

  function closeConfirm() {
    confirmDialog.classList.remove('open');
    confirmDialog.setAttribute('aria-hidden', 'true');
    pendingDeleteIdx = -1;
  }

  // Удаляет лист idx из проекта; содержимое других листов не затрагивается
  function deletePage(idx) {
    if (!activeProject || !Array.isArray(activeProject.pages)) return;
    if (idx < 0 || idx >= activeProject.pages.length || idx === curPage) return;
    ensureAudio();
    playSheetDelete();
    activeProject.pages.splice(idx, 1);
    if (curPage >= 0 && idx < curPage) curPage -= 1;
    if (curPage >= activeProject.pages.length) curPage = activeProject.pages.length - 1;
    if (curPage < 0) {
      ta.value = '';
      prevValue = '';
      strikeRanges = [];
      ta.disabled = true;
      stage.classList.add('no-sheet');
    }
    activeProject.updatedAt = Date.now();
    scheduleSave();
    lastRailSig = null;
    render({ noAnim: true, silent: true });
    if (curPage >= 0) ta.focus({ preventScroll: true });
  }

  confirmOk.addEventListener('click', () => {
    const idx = pendingDeleteIdx;
    closeConfirm();
    if (idx >= 0) deletePage(idx);
  });
  confirmCancel.addEventListener('click', closeConfirm);
  confirmDialog.addEventListener('click', (e) => { if (e.target === confirmDialog) closeConfirm(); });

  function pointInTrash(x, y) {
    if (!trashZone) return false;
    const r = trashZone.getBoundingClientRect();
    return x >= r.left - 10 && x <= r.right + 10 && y >= r.top - 10 && y <= r.bottom + 10;
  }

  function startThumbDrag(e, idx, thumbEl) {
    if (e.button != null && e.button !== 0) return;
    if (e.target.closest('.thumb-del, .thumb-edit')) return;
    if (thumbDrag) return;
    thumbDrag = {
      idx,
      thumbEl,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dragged: false,
      overTrash: false,
      ghost: null,
    };
    window.addEventListener('pointermove', onThumbDragMove, { passive: false });
    window.addEventListener('pointerup', onThumbDragEnd);
    window.addEventListener('pointercancel', onThumbDragCancel);
  }

  function onThumbDragMove(e) {
    const d = thumbDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.dragged) {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) < 8) return;
      // на сенсорном экране вертикальный свайп — это прокрутка списка листов, а не перетаскивание
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        // в портрете панель листов горизонтальная: свайп пальцем прокручивает её,
        // а не перетаскивает лист (удаление — крестиком)
        const portraitRail = window.innerHeight >= window.innerWidth;
        if (portraitRail || Math.abs(dy) >= Math.abs(dx)) {
          suppressThumbClickUntil = performance.now() + 350;
          cleanupThumbDrag();
          return;
        }
      }
      d.dragged = true;
      const cvSrc = d.thumbEl.querySelector('canvas');
      if (!cvSrc) return;
      const rect = cvSrc.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'thumb-ghost';
      ghost.style.width = rect.width + 'px';
      const cv = document.createElement('canvas');
      cv.width = cvSrc.width;
      cv.height = cvSrc.height;
      cv.getContext('2d').drawImage(cvSrc, 0, 0);
      ghost.appendChild(cv);
      ghost.style.left = (e.clientX - rect.width / 2) + 'px';
      ghost.style.top = (e.clientY - 20) + 'px';
      document.body.appendChild(ghost);
      d.ghost = ghost;
      d.thumbEl.classList.add('dragging');
      document.body.classList.add('dragging-page');
      suppressThumbClickUntil = performance.now() + 600;
    }
    if (d.ghost) {
      const gw = parseFloat(d.ghost.style.width) || 150;
      d.ghost.style.left = (e.clientX - gw / 2) + 'px';
      d.ghost.style.top = (e.clientY - 20) + 'px';
    }
    const over = pointInTrash(e.clientX, e.clientY);
    if (over !== d.overTrash) {
      d.overTrash = over;
      trashZone.classList.toggle('over', over);
      if (d.ghost) d.ghost.classList.toggle('over-trash', over);
    }
    e.preventDefault();
  }

  function cleanupThumbDrag() {
    const d = thumbDrag;
    if (!d) return;
    if (d.ghost) d.ghost.remove();
    if (d.thumbEl) d.thumbEl.classList.remove('dragging');
    document.body.classList.remove('dragging-page');
    if (trashZone) trashZone.classList.remove('over');
    window.removeEventListener('pointermove', onThumbDragMove);
    window.removeEventListener('pointerup', onThumbDragEnd);
    window.removeEventListener('pointercancel', onThumbDragCancel);
    thumbDrag = null;
  }

  function cancelThumbDrag() {
    cleanupThumbDrag();
  }

  function onThumbDragEnd(e) {
    const d = thumbDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    const wasDragged = d.dragged;
    const over = d.overTrash || pointInTrash(e.clientX, e.clientY);
    const idx = d.idx;
    cleanupThumbDrag();
    if (wasDragged) {
      suppressThumbClickUntil = performance.now() + 600;
      if (over) requestDeletePage(idx);
    }
  }

  function onThumbDragCancel(e) {
    const d = thumbDrag;
    if (!d || (e && e.pointerId !== d.pointerId)) return;
    cleanupThumbDrag();
  }


  function renderPageCanvas(lines, canvasW, notesRows, pageStrikes) {
    const g = geo;
    const strikes = sanitizeStrikes(pageStrikes);
    const s = canvasW / g.pw;
    const ch = Math.round(g.ph * s);
    const cv = document.createElement('canvas');
    cv.width = canvasW;
    cv.height = ch;
    const c = cv.getContext('2d');

    c.fillStyle = (THEMES[themeId] && THEMES[themeId].paper) || '#f8f2e4';
    c.fillRect(0, 0, canvasW, ch);

    // линовка и линия поля
    if (ruleCfg.on) {
      const rr = hexToRgb(ruleCfg.color);
      const baseA = ruleCfg.opacity;
      const thick = Math.max(0.75, ruleCfg.width * s);
      const step = ruleCfg.step;
      const nH = Math.floor(g.rows / step + 1e-6);

      if (ruleCfg.type === 'dots') {
        const dotCss = Math.max(0.9, g.fs * 0.045 * (ruleCfg.width >= 1.5 ? 1.35 : 1));
        c.fillStyle = `rgba(${rr.r}, ${rr.g}, ${rr.b}, ${Math.min(0.9, baseA * 1.35).toFixed(3)})`;
        for (let j = 0; j < nH; j++) {
          const y = (g.padTop + (j + 0.5) * step * g.lh) * s;
          for (let k = 0; k < g.cols; k++) {
            const x = (g.padL + (k + 0.5) * g.cw) * s;
            c.beginPath();
            c.arc(x, y, dotCss * s, 0, Math.PI * 2);
            c.fill();
          }
        }
      } else {
        c.strokeStyle = `rgba(${rr.r}, ${rr.g}, ${rr.b}, ${baseA.toFixed(3)})`;
        c.lineWidth = thick;
        c.lineCap = 'butt';
        for (let k = 1; k <= nH; k++) {
          const y = (g.padTop + k * step * g.lh) * s;
          c.beginPath();
          c.moveTo(g.padL * s, y);
          c.lineTo((g.pw - g.padR) * s, y);
          c.stroke();
        }
        if (ruleCfg.type === 'grid') {
          for (let k = 1; k <= g.cols; k++) {
            const x = (g.padL + k * g.cw) * s;
            c.beginPath();
            c.moveTo(x, g.padTop * s);
            c.lineTo(x, (g.padTop + g.rows * g.lh) * s);
            c.stroke();
          }
        }
      }

      if (ruleCfg.margin) {
        c.strokeStyle = `rgba(${rr.r}, ${rr.g}, ${rr.b}, ${Math.min(0.9, baseA * 1.9).toFixed(3)})`;
        c.lineWidth = Math.max(0.9, 1 * s);
        const mx = (g.padL - g.fs * 0.45) * s;
        c.beginPath();
        c.moveTo(mx, g.padTop * s);
        c.lineTo(mx, (g.padTop + g.rows * g.lh) * s);
        c.stroke();
      }
    }

    // пометки на полях слева
    if (Array.isArray(notesRows) && notesRows.length) {
      const size = g.fs * s * 0.95;
      const r = size / 2;
      const baseX = g.padL * s * 0.42;
      const minX = r + 3 * s;
      const maxX = Math.max(minX, (g.padL - g.fs * 0.45) * s - r - 2 * s);
      const placed = pinPositions(notesRows, size, baseX, minX, maxX);
      for (const p of placed) {
        const cy = (g.padTop + (p.row + 0.5) * g.lh) * s;
        const st = PIN_COLORS[p.type] || PIN_COLORS.pin;
        c.beginPath();
        c.arc(p.x, cy, r, 0, Math.PI * 2);
        c.fillStyle = st[0];
        c.fill();
        c.lineWidth = Math.max(0.8, s);
        c.strokeStyle = 'rgba(0,0,0,0.25)';
        c.stroke();
        c.fillStyle = st[1];
        c.font = `700 ${(size * 0.58).toFixed(2)}px "Segoe UI Symbol", "Segoe UI", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(PIN_SYMBOLS[p.type] || '!', p.x, cy + size * 0.04);
      }
    }

    // текст
    c.fillStyle = fontCfg.color;
    c.font = fontCss((g.fs * s).toFixed(2));
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    const fontPx = g.fs * s;
    for (let r = 0; r < lines.length && r < g.rows; r++) {
      const L = lines[r];
      if (!L || !L.text) continue;
      const y = (g.padTop + (r + 0.5) * g.lh) * s + fontPx * 0.03;
      const ind = L.indent || 0;
      for (let k = 0; k < L.text.length; k++) {
        const chx = L.text[k];
        if (chx === ' ') continue;
        c.fillText(chx, (g.padL + (ind + k + 0.5) * g.cw) * s, y);
      }
      // зачёркнутые символы (исправления в режиме печатной машинки)
      if (strikes.length) {
        let k = 0;
        while (k < L.text.length) {
          if (!isStruckIn(strikes, L.start + k)) { k++; continue; }
          let k2 = k;
          while (k2 + 1 < L.text.length && isStruckIn(strikes, L.start + k2 + 1)) k2++;
          const x1 = (g.padL + (ind + k + 0.14) * g.cw) * s;
          const x2 = (g.padL + (ind + k2 + 0.86) * g.cw) * s;
          c.save();
          c.globalAlpha = 0.85;
          c.strokeStyle = fontCfg.color;
          c.lineWidth = Math.max(1.2, fontPx * 0.075);
          c.beginPath();
          c.moveTo(x1, y - fontPx * 0.02);
          c.lineTo(x2, y - fontPx * 0.02);
          c.stroke();
          c.restore();
          k = k2 + 1;
        }
      }
    }
    return cv;
  }

  /* ============================================================
     ГЕНЕРАЦИЯ PDF (без внешних библиотек, JPEG-страницы внутри PDF)
     ============================================================ */

  function buildPdf(jpegs, pw, ph) {
    const enc = new TextEncoder();
    const parts = [];
    let length = 0;
    const put = (x) => {
      const b = (typeof x === 'string') ? enc.encode(x) : x;
      parts.push(b);
      length += b.length;
    };

    put('%PDF-1.4\n');
    put(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

    const n = jpegs.length;
    const total = 2 + n * 3;
    const offsets = new Array(total + 1).fill(0);
    const objStart = (id) => { offsets[id] = length; put(id + ' 0 obj\n'); };

    objStart(1);
    put('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    const kids = [];
    for (let i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    objStart(2);
    put(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>\nendobj\n`);

    for (let i = 0; i < n; i++) {
      const pageId = 3 + i * 3;
      const contentId = 4 + i * 3;
      const imageId = 5 + i * 3;
      const jpeg = jpegs[i];
      // A4: альбомные листы — 841.89×595.28 pt, портретные (обложка) — 595.28×841.89 pt
      const W = jpeg.width > jpeg.height ? 841.89 : 595.28;
      const H = W * jpeg.height / jpeg.width;

      objStart(pageId);
      put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] ` +
          `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);

      const content = `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Im0 Do Q\n`;
      objStart(contentId);
      put(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

      objStart(imageId);
      put(`<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>\nstream\n`);
      put(jpeg.bytes);
      put('\nendstream\nendobj\n');
    }

    const xref = length;
    put(`xref\n0 ${total + 1}\n`);
    put('0000000000 65535 f \n');
    for (let id = 1; id <= total; id++) {
      put(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    }
    put(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let p = 0;
    for (const b of parts) { out.set(b, p); p += b.length; }
    return out;
  }

  function canvasToJpeg(cv, quality = 0.9) {
    const b64 = cv.toDataURL('image/jpeg', quality).split(',')[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return { bytes, width: cv.width, height: cv.height };
  }

  function savePdfBytes(pdf, filename) {
    // Android-приложение: сохраняем PDF через нативный мост в «Загрузки»
    if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
      try {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < pdf.length; i += chunk) {
          bin += String.fromCharCode.apply(null, pdf.subarray(i, i + chunk));
        }
        window.AndroidBridge.savePdf(String(filename || 'mashinka.pdf'), btoa(bin));
        return;
      } catch (e) {
        console.warn('AndroidBridge.savePdf error', e);
      }
    }
    const blob = new Blob([pdf], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6000);
  }

  function safeFileName(name) {
    const s = String(name || 'проект').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ');
    return s || 'проект';
  }

  // Полный PDF проекта: обложка + листы
  async function exportProjectPdf(project, pageEntries, filename) {
    if (!geo || !project) return;
    try {
      const cvCover = await renderCoverCanvas(project, 1240);
      const jpegs = [canvasToJpeg(cvCover)];
      for (const entry of pageEntries) {
        const lines = entry.lines || [];
        const notes = resolveNotesForLines(entry.notes || [], lines, geo.rows);
        jpegs.push(canvasToJpeg(renderPageCanvas(lines, 1240, notes, entry.strikes || [])));
      }
      savePdfBytes(buildPdf(jpegs), filename);
    } catch (err) {
      console.error('PDF error', err);
    }
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('image load error'));
      img.src = src;
    });
  }

  function wrapCanvasText(c, text, maxWidth, maxLines) {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (c.measureText(test).width <= maxWidth) {
        cur = test;
        continue;
      }
      if (!cur) {
        let part = '';
        for (const ch of w) {
          if (part && c.measureText(part + ch).width > maxWidth) { lines.push(part); part = ch; }
          else part += ch;
        }
        cur = part;
      } else {
        lines.push(cur);
        cur = w;
        if (c.measureText(cur).width > maxWidth) {
          let part = '';
          for (const ch of cur) {
            if (part && c.measureText(part + ch).width > maxWidth) { lines.push(part); part = ch; }
            else part += ch;
          }
          cur = part;
        }
      }
    }
    if (cur) lines.push(cur);
    if (!lines.length) lines.push('');
    if (lines.length > maxLines) {
      const cut = lines.slice(0, maxLines);
      cut[maxLines - 1] = cut[maxLines - 1].replace(/.{0,1}$/, '…');
      return cut;
    }
    return lines;
  }

  // Обложка проекта в PDF (пропорция 3:4)
  async function renderCoverCanvas(project, canvasW) {
    const W = canvasW;
    const H = Math.round(W * 4 / 3);
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const c = cv.getContext('2d');
    const cover = project.cover || { type: 'preset', preset: 'paper' };
    const preset = COVER_PRESETS.includes(cover.preset) ? cover.preset : 'paper';

    let fg = '#f1e5cf';
    let fade = 'rgba(0,0,0,0.58)';
    let img = null;
    if (cover.type === 'image' && cover.image) {
      try { img = await loadImage(cover.image); } catch (e) { img = null; }
    }

    if (img) {
      const sc = Math.max(W / img.width, H / img.height);
      const dw = img.width * sc;
      const dh = img.height * sc;
      c.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      fg = '#fff7e9';
      fade = 'rgba(0,0,0,0.78)';
    } else if (preset === 'paper') {
      c.fillStyle = '#f2e9d7';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(72, 94, 150, 0.24)';
      c.lineWidth = Math.max(1, W * 0.0013);
      const step = W * 0.056;
      for (let y = H * 0.09; y < H; y += step) {
        c.beginPath(); c.moveTo(W * 0.09, y); c.lineTo(W * 0.91, y); c.stroke();
      }
      fg = '#1c1926';
      fade = 'rgba(244,236,220,0.92)';
    } else if (preset === 'kraft') {
      c.fillStyle = '#b5854f';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(60, 35, 15, 0.1)';
      c.lineWidth = Math.max(1, W * 0.0015);
      for (let y = 0; y < H; y += W * 0.02) {
        c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
      }
      fg = '#2b1a0d';
      fade = 'rgba(181,133,79,0.92)';
    } else if (preset === 'blueprint') {
      c.fillStyle = '#214c7a';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(255,255,255,0.12)';
      c.lineWidth = Math.max(1, W * 0.0012);
      const st = W * 0.052;
      for (let x = 0; x <= W; x += st) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = 0; y <= H; y += st) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      fg = '#e9f2ff';
      fade = 'rgba(10,30,55,0.78)';
    } else if (preset === 'olive') {
      const gr = c.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, '#5e6c45'); gr.addColorStop(0.6, '#39432b'); gr.addColorStop(1, '#232a19');
      c.fillStyle = gr;
      c.fillRect(0, 0, W, H);
      fg = '#f3ecd8';
      fade = 'rgba(20,26,14,0.62)';
    } else {
      const gr = c.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, '#2b3a54'); gr.addColorStop(0.58, '#151d2c'); gr.addColorStop(1, '#0a0e16');
      c.fillStyle = gr;
      c.fillRect(0, 0, W, H);
      fg = '#f1e5cf';
      fade = 'rgba(0,0,0,0.55)';
    }

    // нижнее затемнение под заголовок
    const g2 = c.createLinearGradient(0, H * 0.25, 0, H);
    g2.addColorStop(0, 'rgba(0,0,0,0)');
    g2.addColorStop(1, fade);
    c.fillStyle = g2;
    c.fillRect(0, H * 0.25, W, H * 0.75);

    // корешок
    const spine = c.createLinearGradient(0, 0, W * 0.055, 0);
    spine.addColorStop(0, 'rgba(0,0,0,0.42)');
    spine.addColorStop(0.55, 'rgba(255,255,255,0.07)');
    spine.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = spine;
    c.fillRect(0, 0, W * 0.055, H);

    // бренд
    c.fillStyle = fg;
    c.globalAlpha = 0.7;
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.font = `700 ${Math.round(W * 0.022)}px "Courier New", Courier, monospace`;
    c.fillText(lang === 'en' ? 'M A N U S C R I P T' : 'М А Н У С К Р И П Т', W * 0.085, H * 0.06);
    c.globalAlpha = 1;

    // заголовок
    const title = String(project.name || 'Без названия').trim() || 'Без названия';
    const maxTextW = W * 0.82;
    let fontSize = Math.round(W * 0.078);
    let lines = [title];
    for (;;) {
      c.font = `700 ${fontSize}px "Courier New", Courier, monospace`;
      lines = wrapCanvasText(c, title, maxTextW, 4);
      if (lines.length <= 4 || fontSize <= W * 0.035) break;
      fontSize = Math.round(fontSize * 0.9);
    }
    const lineH = fontSize * 1.28;
    c.textBaseline = 'alphabetic';
    c.fillStyle = fg;
    c.shadowColor = (preset === 'paper' || preset === 'kraft') && !img ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.45)';
    c.shadowBlur = W * 0.004;
    c.shadowOffsetY = W * 0.002;
    let ty = H * 0.93 - (lines.length - 1) * lineH;
    for (const ln of lines) {
      c.fillText(ln, W * 0.085, ty);
      ty += lineH;
    }
    c.shadowColor = 'transparent';

    // печать статуса проекта (небольшая, под углом, в рамке)
    const stId = PROJECT_STATUSES.includes(project.status) ? project.status : 'new';
    const stampTxt = statusLabel(stId).toUpperCase();
    const stampFs = Math.round(W * 0.030);
    c.save();
    c.translate(W * 0.76, H * 0.15);
    c.rotate(-9 * Math.PI / 180);
    c.font = `700 ${stampFs}px "Courier New", Courier, monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const tw = c.measureText(stampTxt).width + stampFs * 1.1;
    const th = stampFs * 1.9;
    c.globalAlpha = 0.86;
    c.strokeStyle = STATUS_STAMP_COLORS[stId] || STATUS_STAMP_COLORS.new;
    c.lineWidth = Math.max(2, W * 0.0045);
    c.strokeRect(-tw / 2, -th / 2, tw, th);
    const inW = Math.max(1, W * 0.0022);
    c.lineWidth = inW;
    c.strokeRect(-tw / 2 + inW * 2.2, -th / 2 + inW * 2.2, tw - inW * 4.4, th - inW * 4.4);
    c.fillStyle = c.strokeStyle;
    c.fillText(stampTxt, 0, stampFs * 0.04);
    c.restore();
    c.globalAlpha = 1;
    return cv;
  }

  /* ============================================================
     ЗВУК (реальные записи CC0, см. sounds/LICENSES.md)
     ============================================================ */

  const SOUND_KEYS = [
    'sounds/key_1.wav', 'sounds/key_2.wav', 'sounds/key_3.wav', 'sounds/key_4.wav',
    'sounds/key_5.wav', 'sounds/key_6.wav', 'sounds/key_7.wav',
  ];
  const SOUND_LIB = {
    carriage: 'sounds/carriage_return.wav',
    bell: 'sounds/bell.wav',
    paperPick: 'sounds/paper_pick.wav',
    paperSlide: 'sounds/paper_slide.wav',
    sheetDelete: 'sounds/sheet_delete.wav',
  };
  const soundBank = {};
  let soundsPreloaded = false;
  let lastKeyIdx = -1;

  function preloadSounds() {
    if (soundsPreloaded) return;
    soundsPreloaded = true;
    if (window.AndroidBridge && typeof window.AndroidBridge.playSound === 'function') return;
    const urls = SOUND_KEYS.concat(Object.keys(SOUND_LIB).map((k) => SOUND_LIB[k]));
    urls.forEach((url, idx) => {
      if (soundBank[url]) return;
      const isKey = idx < SOUND_KEYS.length;
      const voices = [];
      const voicesCount = isKey ? 3 : 2;
      for (let i = 0; i < voicesCount; i++) {
        const a = new Audio();
        a.preload = 'auto';
        a.src = url;
        try { a.load(); } catch (e) {}
        voices.push(a);
      }
      soundBank[url] = { voices, next: 0 };
    });
  }

  function ensureAudio() {
    preloadSounds();
    return true;
  }

  function playSoundFile(url, volume = 1, rate = 1, delayMs = 0) {
    if (!soundOn || !url) return;
    preloadSounds();
    const start = () => {
      if (!soundOn) return;
      if (window.AndroidBridge && typeof window.AndroidBridge.playSound === 'function') {
        try {
          const name = String(url).split('/').pop().replace(/\.wav$/i, '');
          window.AndroidBridge.playSound(name, volume, rate);
          return;
        } catch (e) {}
      }
      const bank = soundBank[url];
      if (!bank) return;
      const a = bank.voices[bank.next++ % bank.voices.length];
      try {
        a.pause();
        a.currentTime = 0;
        a.volume = Math.max(0, Math.min(1, volume));
        a.playbackRate = Math.max(0.5, Math.min(2, rate));
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    };
    if (delayMs > 0) setTimeout(start, delayMs);
    else start();
  }

  function pickKeySample() {
    let idx = Math.floor(Math.random() * SOUND_KEYS.length);
    if (SOUND_KEYS.length > 1 && idx === lastKeyIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (SOUND_KEYS.length - 1))) % SOUND_KEYS.length;
    }
    lastKeyIdx = idx;
    return SOUND_KEYS[idx];
  }

  // Удар клавиши: настоящие записи клавиш печатной машинки
  function playTypeKey(kind = 'char', vol = 1) {
    if (!soundOn) return;
    const v = Math.max(0.15, Number(vol) || 1);
    if (kind === 'space') {
      // Пробел — реальный удар, чуть тяжелее и ниже
      playSoundFile('sounds/key_5.wav', Math.min(1, 0.78 * v), 0.9 + Math.random() * 0.05);
    } else if (kind === 'delete' || kind === 'backspace') {
      playSoundFile(pickKeySample(), Math.min(1, 0.52 * v), 0.93 + Math.random() * 0.05);
    } else if (kind === 'enter') {
      playLineFeed();
    } else {
      playSoundFile(pickKeySample(), Math.min(1, 0.72 * v), 0.97 + Math.random() * 0.06);
    }
  }

  // Простой UI-щелчок (стикеры, таймер, переключатели) — тихая запись клавиши
  function playClick(vol = 1, pitch = 1, delay = 0) {
    if (!soundOn) return;
    const delayMs = Math.max(0, Number(delay) || 0) * 1000;
    const rate = Math.max(0.65, Math.min(1.35, Number(pitch) || 1));
    playSoundFile('sounds/key_4.wav', Math.min(1, 0.32 * vol), rate, delayMs);
  }

  // Перевод строки / возврат каретки — настоящая запись механизма машинки
  function playLineFeed() {
    if (!soundOn) return;
    playSoundFile(SOUND_LIB.carriage, 0.58, 1.0);
  }

  // Колокольчик — настоящая запись звонка печатной машинки
  function playBell(vol = 1) {
    if (!soundOn) return;
    playSoundFile(SOUND_LIB.bell, Math.min(1, 0.62 * (Number(vol) || 1)), 1.0);
  }

  // Шелест бумаги: paperPick — выбор листа, paperSlide — лист вылетает из машинки
  function playPaperRustle(vol = 1, dur = 0, slide = false) {
    if (!soundOn) return;
    const url = slide ? SOUND_LIB.paperSlide : SOUND_LIB.paperPick;
    const v = Math.max(0.2, Math.min(1.5, Number(vol) || 1));
    playSoundFile(url, Math.min(1, (slide ? 0.62 : 0.72) * v), 1.0);
  }

  // Лист вылетает из машинки — только бумага, без колокольчика
  function playSheetOut() {
    if (!soundOn) return;
    playPaperRustle(0.95, 0.5, true);
  }

  // Удаление листа — смятая и выброшенная бумага
  function playSheetDelete() {
    if (!soundOn) return;
    playSoundFile(SOUND_LIB.sheetDelete, 0.74, 1.0);
  }

  /* ============================================================
     ВЗАИМОДЕЙСТВИЕ
     ============================================================ */

  function jiggle() {
    sheet.classList.remove('strike');
    void sheet.offsetWidth;
    sheet.classList.add('strike');
  }

  sheetPaper.addEventListener('animationend', (e) => {
    if (e.animationName === 'jiggle') sheet.classList.remove('strike');
  });

  // Обработка изменения текста на текущем листе (без автоперехода на следующую страницу)
  function processChange(playSound) {
    if (spellPopup) closeSpellPopup();
    if (curPage < 0 || !activePage()) {
      ta.value = '';
      return;
    }
    const nv = ta.value;
    const ov = prevValue;
    let p = 0;
    const minLen = Math.min(ov.length, nv.length);
    while (p < minLen && ov[p] === nv[p]) p++;
    let s = 0;
    while (s < minLen - p && ov[ov.length - 1 - s] === nv[nv.length - 1 - s]) s++;
    const insFrom = p;
    const insTo = nv.length - s;
    const inserted = insTo > insFrom;

    // Лист не может «переползти» на следующую страницу: держим не больше строк, чем помещается
    if (geo && layoutText(nv, geo.cols, geo.rows, layoutCfg.indent).lines.length > geo.rows) {
      const caret = ta.selectionStart == null ? nv.length : ta.selectionStart;
      const restored = Math.max(0, Math.min(ov.length, caret - Math.max(0, insTo - insFrom)));
      ta.value = ov;
      ta.setSelectionRange(restored, restored);
      ensureAudio();
      playBell(0.35);
      render({ noAnim: true, silent: true });
      return;
    }

    if (playSound) {
      ensureAudio();
      if (inserted) {
        const insText = nv.slice(insFrom, insTo);
        playTypeKey(insText === ' ' ? 'space' : 'char', 0.9);
      } else {
        playTypeKey('delete', 0.85);
      }
      jiggle();
    }

    adjustStrikesForChange(p, ov.length - s, insTo - insFrom);
    const pg = activePage();
    if (pg) pg.strikes = strikeRanges.map((r) => [r[0], r[1]]);
    prevValue = nv;
    if (activeProject && pg) {
      pg.text = nv;
      activeProject.updatedAt = Date.now();
      scheduleSave();
    }
    const freshOK = inserted && (insTo - insFrom) <= 40;
    render({
      live: true,
      freshFrom: freshOK ? insFrom : -1,
      freshTo: freshOK ? insTo : -1,
    });
  }

  function insertText(str) {
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    ta.setRangeText(str, s, e, 'end');
    processChange(true);
  }

  // Ctrl+A в машинке: выделяем весь текст текущего листа (видно подсветкой на бумаге)
  function selectCurrentPage() {
    if (!layout || !geo || curPage < 0) return;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(0, ta.value.length);
    render({ noAnim: true, silent: true });
  }

  // Обычное удаление (не зачёркивание): Shift+Backspace — один символ, Ctrl+Backspace — слово
  function deleteBackwardReal(byWord) {
    const text = ta.value;
    const s = ta.selectionStart == null ? text.length : ta.selectionStart;
    const en = ta.selectionEnd == null ? s : ta.selectionEnd;
    let from = s;
    let to = s;
    if (s !== en) {
      from = Math.min(s, en);
      to = Math.max(s, en);
    } else if (s > 0) {
      from = s - 1;
      to = s;
      if (byWord) {
        let i = s - 1;
        while (i >= 0 && /\s/.test(text[i])) i--;
        while (i >= 0 && !/\s/.test(text[i])) i--;
        from = i + 1;
      }
    } else {
      return false;
    }
    ta.focus({ preventScroll: true });
    ta.setRangeText('', from, to, 'end');
    processChange(false);
    return true;
  }

  // В режиме эмуляции печатной машинки Backspace не стирает, а зачёркивает:
  // букву перед кареткой или выделенный фрагмент. Возвращает true, если обработано.
  function strikeAtCaret() {
    const text = ta.value;
    const s = ta.selectionStart == null ? text.length : ta.selectionStart;
    const en = ta.selectionEnd == null ? s : ta.selectionEnd;
    let from, to, collapseTo = -1;
    if (s !== en) {
      from = Math.min(s, en);
      to = Math.max(s, en);
      collapseTo = to;
    } else {
      let i = s - 1;
      while (i >= 0 && isStruck(i)) i--;
      if (i < 0) return true;
      if (text[i] === '\n' || text[i] === '\r') return false;
      from = i;
      to = i + 1;
    }
    addStrikeRange(from, to);
    if (collapseTo >= 0) ta.setSelectionRange(collapseTo, collapseTo);
    persistProjectStrikes();
    render({ noAnim: true, silent: true });
    return true;
  }

  // Клавиатура
  let lastShiftBackspaceAt = 0;
  window.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && spellPopup) closeSpellPopup();
    if (appSettingsDialog && appSettingsDialog.classList.contains('open')) {
      if (e.key === 'Escape') { e.preventDefault(); closeAppSettings(); }
      return;
    }
    if (confirmDialog.classList.contains('open')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConfirm();
        ta.focus({ preventScroll: true });
      }
      return;
    }
    if (hubVisible) return;
    if (curPage < 0) return;
    const aeNow = document.activeElement;
    if (aeNow && aeNow !== ta && (aeNow.tagName === 'TEXTAREA' || (aeNow.tagName === 'INPUT' && (aeNow.type === 'text' || aeNow.type === 'search' || aeNow.type === 'number')))) return;

    if (e.key === 'Escape' && panelIsOpen()) {
      e.preventDefault();
      closePanel();
      ta.focus({ preventScroll: true });
      return;
    }
    if (e.key === 'Escape' && timerPanel.classList.contains('open')) {
      e.preventDefault();
      closeTimerPanel();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      ensureAudio();
      insertText('    ');
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      pullSheet();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'a' || e.key === 'A' || e.code === 'KeyA')) {
      e.preventDefault();
      selectCurrentPage();
      return;
    }

    // Настоящее удаление в режиме машинки: Shift+Backspace — символ, Ctrl+Backspace — слово
    if (e.key === 'Backspace' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      lastShiftBackspaceAt = performance.now();
      ensureAudio();
      playTypeKey('delete', 0.9);
      lastKeyClick = performance.now();
      jiggle();
      deleteBackwardReal(false);
      return;
    }
    if (e.key === 'Backspace' && (e.ctrlKey || e.metaKey) && !e.altKey) {
      e.preventDefault();
      ensureAudio();
      playTypeKey('delete', 0.9);
      lastKeyClick = performance.now();
      jiggle();
      deleteBackwardReal(true);
      return;
    }

    const ctrlOnly = e.ctrlKey || e.metaKey;
    if (ctrlOnly || e.altKey) return;

    // Если фокус ушёл на кнопку — возвращаем ввод в поле
    if (document.activeElement !== ta) {
      const printable = e.key.length === 1;
      const editable = printable || e.key === 'Backspace' || e.key === 'Enter';
      if (!editable) return;
      e.preventDefault();
      ta.focus({ preventScroll: true });
      if (printable) {
        ensureAudio();
        playTypeKey(e.key === ' ' ? 'space' : 'char', e.key === ' ' ? 1 : 0.9);
        lastKeyClick = performance.now();
        jiggle();
        ta.setRangeText(e.key, ta.selectionStart, ta.selectionEnd, 'end');
        processChange(false);
      } else if (e.key === 'Backspace') {
        ensureAudio();
        playTypeKey('delete', 0.9);
        lastKeyClick = performance.now();
        jiggle();
        if (fontCfg.rough && strikeAtCaret()) return;
        const s = ta.selectionStart;
        const en = ta.selectionEnd;
        if (s !== en) ta.setRangeText('', s, en, 'end');
        else if (s > 0) ta.setRangeText('', s - 1, s, 'end');
        processChange(false);
      } else if (e.key === 'Enter') {
        ensureAudio();
        lastKeyClick = performance.now();
        jiggle();
        ta.setRangeText('\n', ta.selectionStart, ta.selectionEnd, 'end');
        processChange(false);
      }
      return;
    }

    if (e.key === 'Backspace') {
      ensureAudio();
      playTypeKey('delete', 0.9);
      lastKeyClick = performance.now();
      jiggle();
      if (fontCfg.rough && !e.shiftKey && strikeAtCaret()) {
        e.preventDefault();
        return;
      }
    } else if (e.key === 'Enter') {
      ensureAudio();
      lastKeyClick = performance.now();
      jiggle();
    } else if (e.key.length === 1) {
      ensureAudio();
      playTypeKey(e.key === ' ' ? 'space' : 'char', e.key === ' ' ? 1 : 0.9);
      lastKeyClick = performance.now();
      jiggle();
    }
  }, true);

  ta.addEventListener('input', (e) => {
    const isLineBreak = e.inputType === 'insertLineBreak';
    const now = performance.now();
    const play = !isLineBreak && (now - lastKeyClick > 45);
    processChange(play);
  });

  // Некоторые браузеры/оболочки перехватывают Shift+Backspace до keydown —
  // ловим его на keyup как запасной вариант (если keydown уже обработал, пропускаем)
  window.addEventListener('keyup', (e) => {
    if (e.key !== 'Backspace' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (performance.now() - lastShiftBackspaceAt < 350) return;
    if (hubVisible) return;
    if (curPage < 0) return;
    if ((appSettingsDialog && appSettingsDialog.classList.contains('open')) || confirmDialog.classList.contains('open')) return;
    const ae = document.activeElement;
    if (ae && ae !== ta && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && (ae.type === 'text' || ae.type === 'search' || ae.type === 'number')))) return;
    lastShiftBackspaceAt = performance.now();
    ensureAudio();
    playTypeKey('delete', 0.9);
    lastKeyClick = performance.now();
    jiggle();
    deleteBackwardReal(false);
    e.preventDefault();
  }, true);

  // Экранная клавиатура Android: Backspace приходит как beforeinput
  ta.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'deleteContentBackward') return;
    if (!fontCfg.rough || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    if (strikeAtCaret()) {
      e.preventDefault();
      ensureAudio();
      playTypeKey('delete', 0.9);
      lastKeyClick = performance.now();
      jiggle();
    }
  });

  ta.addEventListener('compositionstart', () => { lastKeyClick = performance.now(); });

  // Стрелки / Home / End / выделение двигают каретку без события input
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === ta) render({ noAnim: true, silent: true });
  });

  // Индекс символа под точкой на листе (для клика, выделения мышкой/пальцем)
  function charIndexFromPoint(clientX, clientY) {
    if (!layout || !geo || curPage < 0) return -1;
    const rect = sheet.getBoundingClientRect();
    const y = clientY - rect.top - geo.padTop;
    const x = clientX - rect.left - geo.padL;
    let r = Math.floor(y / geo.lh);
    r = Math.max(0, Math.min(geo.rows - 1, r));
    const li = Math.min(layout.lines.length - 1, r);
    const L = layout.lines[li];
    if (!L) return -1;
    const indent = L.indent || 0;
    const c = Math.max(0, Math.min(L.text.length, Math.round(x / geo.cw) - indent));
    return Math.min(ta.value.length, L.start + c);
  }

  function wordRangeAt(idx) {
    const text = ta.value;
    const isWord = (ch) => /[A-Za-zА-Яа-яЁё0-9_'-]/.test(ch || '');
    let i = Math.max(0, Math.min(text.length, idx));
    if (i > 0 && !isWord(text[i]) && isWord(text[i - 1])) i--;
    if (!isWord(text[i])) return { start: idx, end: idx };
    let a = i;
    let b = i;
    while (a > 0 && isWord(text[a - 1])) a--;
    while (b < text.length && isWord(text[b])) b++;
    return { start: a, end: b };
  }

  let textSelDrag = null;

  function applyTextSelection(a, b) {
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    try { ta.setSelectionRange(start, end, a > b ? 'backward' : 'forward'); }
    catch (e) { ta.setSelectionRange(start, end); }
    render({ noAnim: true, silent: true });
  }

  function stopTextSelection() {
    if (!textSelDrag) return;
    const d = textSelDrag;
    textSelDrag = null;
    window.removeEventListener('pointermove', onTextSelectionMove);
    window.removeEventListener('pointerup', stopTextSelection);
    window.removeEventListener('pointercancel', stopTextSelection);
    return d;
  }

  function onTextSelectionMove(e) {
    const d = textSelDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    const idx = charIndexFromPoint(e.clientX, e.clientY);
    if (idx < 0 || idx === d.last) return;
    d.last = idx;
    applyTextSelection(d.anchor, idx);
  }

  function startTextSelection(e, idx) {
    stopTextSelection();
    textSelDrag = { pointerId: e.pointerId, anchor: idx, last: idx };
    window.addEventListener('pointermove', onTextSelectionMove, { passive: false });
    window.addEventListener('pointerup', stopTextSelection);
    window.addEventListener('pointercancel', stopTextSelection);
  }

  // Тап/клик по сцене: фокус ввода, каретка по клику и выделение перетаскиванием
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.rules-panel, .timer-panel, .time-widget')) return;
    if (e.target.closest('.stage-tools')) {
      if (!e.target.closest('#printBtn')) closePanel();
      return;
    }
    closePanel();
    closeTimerPanel();
    if (e.target.closest('button')) return;
    if (curPage < 0) { render({ noAnim: true, silent: true }); return; }
    e.preventDefault();
    ensureAudio();
    ta.focus({ preventScroll: true });

    if (e.target.closest('#sheet') && layout && geo) {
      const raw = charIndexFromPoint(e.clientX, e.clientY);
      if (raw >= 0) {
        ta.setSelectionRange(raw, raw);
        if (e.button == null || e.button === 0) startTextSelection(e, raw);
      }
    }
    render({ noAnim: true, silent: true });
  });

  // Двойной клик — выделить слово на листе
  stage.addEventListener('dblclick', (e) => {
    if (!e.target.closest('#sheet') || !layout || !geo) return;
    const raw = charIndexFromPoint(e.clientX, e.clientY);
    if (raw < 0) return;
    e.preventDefault();
    stopTextSelection();
    ta.focus({ preventScroll: true });
    const range = wordRangeAt(raw);
    if (range.end > range.start) applyTextSelection(range.start, range.end);
  });

  /* ============================================================
     ПРОЕКТЫ: ХРАНИЛИЩЕ, ЭКРАН ПРОЕКТОВ, ДИАЛОГ, ОБЛОЖКИ
     ============================================================ */

  const hub = $('hub');
  const projectGrid = $('projectGrid');
  const hubEmpty = $('hubEmpty');
  const newProjectBtn = $('newProjectBtn');
  const newProjectBtn2 = $('newProjectBtn2');
  const projectDialog = $('projectDialog');
  const dlgTitle = $('dlgTitle');
  const dlgSaveEl = $('dlgSave');
  const dlgCancel = $('dlgCancel');
  const dlgCoverEl = $('dlgCover');
  const dlgCoverTitle = $('dlgCoverTitle');
  const dlgCoverStamp = $('dlgCoverStamp');
  const dlgStatusEl = $('dlgStatus');
  const dlgTemplateEl = $('dlgTemplate');
  const dlgTemplateRow = $('dlgTemplateRow');
  const dlgTemplateHint = $('dlgTemplateHint');
  const dlgTemplateInfo = $('dlgTemplateInfo');
  const dlgTemplateValue = $('dlgTemplateValue');
  const projectNameEl = $('projectName');
  const coverFileEl = $('coverFile');
  const coverRemoveEl = $('coverRemove');
  const coverPresetsEl = $('coverPresets');
  const backToHubBtn = $('backToHub');
  const projectLabelEl = $('projectLabel');

  /* ---------- сохранение и синхронизация ---------- */

  // В Android-приложении (?app=1) проекты локально хранятся в localStorage WebView,
  // в веб-версии на ПК — на локальном сервере (если он запущен), иначе в localStorage.
  // Дополнительно любой клиент может синхронизироваться с внешним сервером (VPS/ПК в сети).
  const IS_APP = /[?&]app=1\b/.test(location.search);
  const API_BASE = IS_APP ? null : ((location.protocol === 'http:' || location.protocol === 'https:') ? '' : 'http://127.0.0.1:4123');
  const API_PROJECTS = API_BASE === null ? '' : API_BASE + '/api/projects';
  const API_SYNC = API_BASE === null ? '' : API_BASE + '/api/sync';
  const API_SYNC_INFO = API_BASE === null ? '' : API_BASE + '/api/sync-info';
  const SYNC_KEY = 'typewriter.sync.v1';
  const DELETED_KEY = 'typewriter.deleted.v1';

  let serverMode = false;
  let serverPushTimer = 0;
  let serverPushing = false;
  let serverPushAgain = false;
  let deletedMap = {};
  let remoteSyncTimer = 0;
  let syncRunning = false;
  let syncQueued = false;
  let lastSyncAt = 0;
  let lastSyncError = '';

  function sanitizeProjects(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.filter((p) => p && typeof p.id === 'string').map((p) => {
      const c = p.cover && typeof p.cover === 'object' ? p.cover : {};
      const isImg = c.type === 'image' && typeof c.image === 'string' && c.image.slice(0, 5) === 'data:';
      const notes = Array.isArray(p.notes) ? p.notes.filter((n) => n && typeof n === 'object').map((n, i) => ({
        id: typeof n.id === 'string' && n.id ? n.id : ('n' + i + '_' + (p.id || '')),
        type: PIN_TYPES.includes(n.type) ? n.type : 'pin',
        anchor: Math.max(0, Math.round(Number(n.anchor) || 0)),
      })) : [];
      const pages = Array.isArray(p.pages) ? sanitizePages(p.pages) : undefined;
      return {
        id: p.id,
        name: String(p.name || 'Без названия'),
        text: typeof p.text === 'string' ? p.text : '',
        pages,
        cover: {
          type: isImg ? 'image' : 'preset',
          preset: COVER_PRESETS.includes(c.preset) ? c.preset : 'paper',
          image: isImg ? c.image : '',
        },
        notes,
        status: PROJECT_STATUSES.includes(p.status) ? p.status : 'new',
        template: templateId(p.template),
        font: (p.font && typeof p.font === 'object') ? sanitizeFontCfg(Object.assign({}, FONT_DEFAULTS, p.font)) : undefined,
        strikes: Array.isArray(p.strikes) ? sanitizeStrikes(p.strikes) : undefined,
        rules: (p.rules && typeof p.rules === 'object') ? sanitizeRuleCfg(Object.assign({}, RULE_DEFAULTS, p.rules)) : undefined,
        layout: (p.layout && typeof p.layout === 'object') ? sanitizeLayoutCfg(Object.assign({}, LAYOUT_DEFAULTS, p.layout)) : undefined,
        createdAt: Number(p.createdAt) || Date.now(),
        updatedAt: Number(p.updatedAt) || Number(p.createdAt) || Date.now(),
      };
    });
  }

  function sanitizeDeleted(raw) {
    const out = {};
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        const v = Number(raw[k]);
        if (k && isFinite(v) && v > 0) out[k] = v;
      }
    }
    return out;
  }

  function loadDeleted() {
    try { return sanitizeDeleted(JSON.parse(localStorage.getItem(DELETED_KEY) || '{}')); } catch (e) { return {}; }
  }

  function loadLocalProjects() {
    try {
      const raw = localStorage.getItem(PROJECTS_KEY);
      if (!raw) return [];
      return sanitizeProjects(JSON.parse(raw));
    } catch (e) {
      return [];
    }
  }

  function saveLocalOnly() {
    try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects)); } catch (e) {}
    try { localStorage.setItem(DELETED_KEY, JSON.stringify(deletedMap)); } catch (e) {}
  }

  function normalizeSyncUrl(u) {
    let s = String(u || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    return s.replace(/\/+$/, '');
  }

  // Облачный сервер по умолчанию: синхронизация включается автоматически при запуске.
  // Если пользователь сохранил свои настройки (или нажал «Отключить»), используется сохранённое.
  const DEFAULT_SYNC = {
    url: '',
    token: '',
  };

  function loadSyncCfg() {
    try {
      const stored = localStorage.getItem(SYNC_KEY);
      if (stored !== null) {
        const raw = JSON.parse(stored) || {};
        return { url: normalizeSyncUrl(raw.url || ''), token: String(raw.token || '').trim() };
      }
    } catch (e) {
      return { url: DEFAULT_SYNC.url, token: DEFAULT_SYNC.token };
    }
    return { url: DEFAULT_SYNC.url, token: DEFAULT_SYNC.token };
  }

  let remoteCfg = loadSyncCfg();
  function saveSyncCfg() {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(remoteCfg)); } catch (e) {}
  }
  function hasRemoteSync() { return !!(remoteCfg && remoteCfg.url); }

  async function fetchJsonWithTimeout(url, opts, ms) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, Object.assign({ cache: 'no-store', signal: ctrl.signal }, opts || {}));
      let data = null;
      try { data = await r.json(); } catch (e) {}
      if (!r.ok) {
        const err = new Error('HTTP ' + r.status);
        err.status = r.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(to);
    }
  }

  // Применяем объединённое состояние: сервер уже слил версии, но ответ мог прийти
  // на запрос, отправленный ДО последних правок — поэтому локально более свежие
  // версии проектов и надгробия не затираем, а оставляем и досинхронизируем.
  function applyMergedState(merged) {
    if (!merged || typeof merged !== 'object' || !Array.isArray(merged.projects)) return false;
    const map = new Map();
    for (const p of sanitizeProjects(merged.projects)) map.set(p.id, p);
    let localNewer = false;
    for (const p of projects) {
      const cur = map.get(p.id);
      if (!cur || (p.updatedAt || 0) > (cur.updatedAt || 0)) {
        map.set(p.id, p);
        localNewer = true;
      }
    }
    const del = sanitizeDeleted(merged.deleted);
    for (const k of Object.keys(deletedMap)) {
      const ts = deletedMap[k];
      if (!del[k] || ts > del[k]) { del[k] = ts; localNewer = true; }
    }
    const nextProjects = [];
    for (const [id, p] of map) {
      if (del[id] && del[id] >= (p.updatedAt || 0)) continue;
      if (del[id] && (p.updatedAt || 0) > del[id]) delete del[id];
      nextProjects.push(p);
    }
    const nextDeleted = del;

    const same = JSON.stringify(nextProjects) === JSON.stringify(projects) &&
                 JSON.stringify(nextDeleted) === JSON.stringify(deletedMap);
    if (same) {
      if (localNewer) { if (serverMode) scheduleServerPush(); if (hasRemoteSync()) scheduleRemoteSync(); }
      return false;
    }

    projects = nextProjects;
    deletedMap = nextDeleted;
    saveLocalOnly();
    if (localNewer) { if (serverMode) scheduleServerPush(); if (hasRemoteSync()) scheduleRemoteSync(); }

    if (activeProject) {
      const fresh = projects.find((p) => p.id === activeProject.id);
      if (!fresh) {
        activeProject = null;
        hubVisible = true;
        closePanel();
        syncDialog.classList.remove('open');
        syncDialog.setAttribute('aria-hidden', 'true');
        projectDialog.classList.remove('open');
        ta.blur();
        hub.classList.add('show');
        renderHub();
        return true;
      }
      if (!Array.isArray(fresh.pages)) ensureProjectPages(fresh, computeGeometry(geo ? geo.pw : 760));
      activeProject = fresh;
      projectLabelEl.textContent = fresh.name;
      const freshPages = fresh.pages || [];
      let needReload = false;
      if (curPage >= freshPages.length) {
        curPage = freshPages.length ? freshPages.length - 1 : -1;
        needReload = true;
      }
      const pgNow = curPage >= 0 ? freshPages[curPage] : null;
      if (!pgNow) {
        if (ta.value !== '' || !ta.disabled) {
          curPage = -1;
          ta.value = '';
          prevValue = '';
          strikeRanges = [];
          ta.disabled = true;
          stage.classList.add('no-sheet');
          needReload = true;
        }
      } else {
        const strikesNow = sanitizeStrikes(pgNow.strikes);
        if ((pgNow.text || '') !== ta.value || JSON.stringify(strikesNow) !== JSON.stringify(strikeRanges)) {
          ta.value = pgNow.text || '';
          prevValue = ta.value;
          strikeRanges = strikesNow;
          ta.disabled = false;
          stage.classList.remove('no-sheet');
          const len = ta.value.length;
          ta.setSelectionRange(len, len);
          needReload = true;
        }
      }
      if (needReload) {
        curLine = 0;
        lastCompleted = -1;
        lastRailSig = null;
        lastRailPages = [];
        layout = null;
        resize();
      } else if (geo) {
        lastRailSig = null;
        render({ noAnim: true, silent: true });
      }
    }
    renderHub();
    return true;
  }

  function humanSyncError(e) {
    const m = String((e && e.message) || e);
    if (m.indexOf('401') !== -1 || m.indexOf('403') !== -1) return t('syncWrongCode');
    if (m.indexOf('abort') !== -1 || m.indexOf('Failed to fetch') !== -1 || m.indexOf('NetworkError') !== -1) return t('syncUnavailable');
    return m;
  }

  // В Android-приложении HTTP-запрос идёт через нативный мост (WebView из file:// блокирует CORS)
  function nativeSyncPost(url, token, bodyStr) {
    return new Promise((resolve, reject) => {
      try {
        const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        window.AndroidBridge.startSync(id, url, token || '', bodyStr);
        const t0 = Date.now();
        const iv = setInterval(() => {
          let res = '';
          try { res = window.AndroidBridge.pollSync(id); } catch (e) { res = ''; }
          if (res) {
            clearInterval(iv);
            if (res.slice(0, 3) === 'OK\n') {
              try { resolve(JSON.parse(res.slice(3))); } catch (e) { reject(new Error('bad json')); }
            } else if (res.slice(0, 2) === 'E:') {
              const msg = res.slice(2);
              const m = /HTTP (\d+)/.exec(msg);
              const err = new Error(m ? ('HTTP ' + m[1]) : msg);
              if (m) err.status = Number(m[1]);
              reject(err);
            } else {
              reject(new Error('native sync error'));
            }
          } else if (Date.now() - t0 > 35000) {
            clearInterval(iv);
            reject(new Error('abort timeout'));
          }
        }, 120);
      } catch (e) {
        reject(e);
      }
    });
  }

  // Синхронизация с внешним сервером (VPS / ПК в сети)
  async function syncNow() {
    const base = remoteCfg.url;
    if (!base) return false;
    if (syncRunning) { syncQueued = true; return false; }
    syncRunning = true;
    refreshSyncStatusUi();
    try {
      if (activeProject) {
        syncCurrentPageState();
        activeProject.updatedAt = Date.now();
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
        saveLocalOnly();
      }
      const payload = JSON.stringify({ projects, deleted: deletedMap });
      let merged;
      if (window.AndroidBridge && typeof window.AndroidBridge.startSync === 'function') {
        merged = await nativeSyncPost(base + '/api/sync', remoteCfg.token, payload);
      } else {
        const headers = { 'Content-Type': 'application/json' };
        if (remoteCfg.token) headers['X-Mashinka-Token'] = remoteCfg.token;
        merged = await fetchJsonWithTimeout(base + '/api/sync', {
          method: 'POST',
          headers,
          body: payload,
        }, 20000);
      }
      applyMergedState(merged);
      lastSyncAt = Date.now();
      lastSyncError = '';
    } catch (e) {
      lastSyncError = humanSyncError(e);
      console.warn('Синхронизация не удалась:', lastSyncError, (e && e.message) || '');
    } finally {
      syncRunning = false;
      refreshSyncStatusUi();
      if (syncQueued) {
        syncQueued = false;
        if (hasRemoteSync()) setTimeout(() => syncNow(), 60);
      }
    }
    return !lastSyncError;
  }

  function scheduleRemoteSync() {
    if (!hasRemoteSync() || remoteSyncTimer) return;
    remoteSyncTimer = setTimeout(() => { remoteSyncTimer = 0; syncNow(); }, 900);
  }

  // Загрузка: локальный сервер (ПК) + внешняя синхронизация.
  // Важно: локальное и серверное состояния СЛИВАЮТСЯ (POST /api/sync), а не перезаписываются,
  // поэтому локальные правки (например, новая обложка) не теряются.
  async function initPersistence() {
    if (API_BASE !== null) {
      try {
        const health = await fetchJsonWithTimeout(API_BASE + '/api/health', {}, 900);
        if (health && health.ok) {
          serverMode = true;
          const merged = await fetchJsonWithTimeout(API_SYNC, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projects, deleted: deletedMap }),
          }, 3500);
          if (merged && Array.isArray(merged.projects)) {
            const nextProjects = sanitizeProjects(merged.projects);
            const nextDeleted = sanitizeDeleted(merged.deleted);
            const changed = JSON.stringify(nextProjects) !== JSON.stringify(projects) ||
                            JSON.stringify(nextDeleted) !== JSON.stringify(deletedMap);
            if (changed) {
              projects = nextProjects;
              deletedMap = nextDeleted;
              saveLocalOnly();
              renderHub();
            }
          }
        }
      } catch (e) {
        serverMode = false;
      }
    }
    // автоматическая синхронизация при запуске приложения
    if (hasRemoteSync()) await syncNow();
    window.addEventListener('focus', () => {
      if (hasRemoteSync() && !syncRunning) syncNow();
    });
    window.addEventListener('pageshow', () => {
      if (hasRemoteSync() && !syncRunning) syncNow();
    });
    setInterval(() => {
      if (hasRemoteSync() && !document.hidden && !syncRunning) syncNow();
    }, 15000);
  }

  // Сохранение на локальный сервер (ПК-версия)
  function pushToServer() {
    if (!serverMode) return;
    if (serverPushing) { serverPushAgain = true; return; }
    serverPushing = true;
    serverPushAgain = false;
    fetch(API_SYNC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects, deleted: deletedMap }),
    })
      .then((r) => r.json().then((j) => { if (!r.ok) throw new Error('HTTP ' + r.status); return j; }))
      .then((merged) => { applyMergedState(merged); })
      .catch((e) => { console.warn('Сохранение на сервер не удалось:', e); })
      .finally(() => {
        serverPushing = false;
        if (serverPushAgain) { serverPushAgain = false; pushToServer(); }
      });
  }

  function scheduleServerPush() {
    if (!serverMode || serverPushTimer) return;
    serverPushTimer = setTimeout(() => { serverPushTimer = 0; pushToServer(); }, 100);
  }

  function saveProjectsNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    saveLocalOnly();
    if (serverMode) scheduleServerPush();
    if (hasRemoteSync()) scheduleRemoteSync();
  }

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = 0; saveProjectsNow(); }, 350);
  }

  function flushActiveProject() {
    if (!activeProject) return;
    syncCurrentPageState();
    activeProject.updatedAt = Date.now();
    saveLocalOnly();
    if (serverMode) {
      if (serverPushTimer) { clearTimeout(serverPushTimer); serverPushTimer = 0; }
      pushToServer();
    }
    if (hasRemoteSync() && remoteCfg.token && navigator.sendBeacon) {
      try {
        const blob = new Blob([JSON.stringify({ projects, deleted: deletedMap })], { type: 'application/json' });
        if (blob.size < 60000) {
          navigator.sendBeacon(remoteCfg.url + '/api/sync?token=' + encodeURIComponent(remoteCfg.token), blob);
        }
      } catch (e) {}
    }
  }

  function formatDate(ts) {
    try {
      const d = new Date(ts);
      const loc = lang === 'en' ? 'en-GB' : 'ru-RU';
      return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) + ', ' +
        d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function projectStats(p) {
    if (Array.isArray(p.pages)) {
      const chars = p.pages.reduce((n, pg) => n + ((pg && typeof pg.text === 'string') ? pg.text.length : 0), 0);
      return { lay: null, sheets: p.pages.length, chars };
    }
    const cols = geo ? geo.cols : BASE_COLS;
    const rows = geo ? geo.rows : 28;
    const lay = layoutText(p.text || '', cols, rows, (p.layout && Number(p.layout.indent)) || 0);
    return {
      lay,
      sheets: lay.pages.filter(pageHasText).length,
      chars: (p.text || '').length,
    };
  }

  function applyCoverStyleToEl(el, cover) {
    const preset = COVER_PRESETS.includes(cover && cover.preset) ? cover.preset : 'paper';
    el.classList.remove('cover-image', 'preset-paper', 'preset-ink', 'preset-kraft', 'preset-blueprint', 'preset-olive');
    el.style.backgroundImage = '';
    if (cover && cover.type === 'image' && cover.image) {
      el.classList.add('cover-image');
      el.style.backgroundImage = 'url("' + cover.image + '")';
    } else {
      el.classList.add('preset-' + preset);
    }
  }

  function makeCoverEl(project) {
    const el = document.createElement('div');
    el.className = 'cover';
    applyCoverStyleToEl(el, project.cover || { type: 'preset', preset: 'paper' });
    const brand = document.createElement('span');
    brand.className = 'cover-brand';
    brand.textContent = lang === 'en' ? 'MANUSCRIPT' : 'МАНУСКРИПТ';
    const stamp = document.createElement('span');
    stamp.className = 'cover-stamp';
    applyStampToEl(stamp, project.status);
    const title = document.createElement('span');
    title.className = 'cover-title';
    title.textContent = project.name || t('untitled');
    el.append(brand, stamp, title);
    return el;
  }

  function renderHub() {
    projects.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    projectGrid.innerHTML = '';
    const has = projects.length > 0;
    hubEmpty.classList.toggle('show', !has);
    projectGrid.style.display = has ? '' : 'none';

    for (const p of projects) {
      const card = document.createElement('article');
      card.className = 'project-card';
      card.dataset.id = p.id;

      const coverWrap = document.createElement('div');
      coverWrap.className = 'project-cover-wrap';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'project-open';
      openBtn.title = t('openProjectTitle');
      openBtn.appendChild(makeCoverEl(p));
      openBtn.addEventListener('click', () => openProject(p));

      const bDel = document.createElement('button');
      bDel.type = 'button';
      bDel.className = 'project-del';
      bDel.dataset.act = 'delete';
      bDel.title = t('deleteProjectTitle');
      bDel.setAttribute('aria-label', t('deleteProjectTitle'));
      bDel.addEventListener('click', (e) => { e.stopPropagation(); deleteProject(p); });
      coverWrap.append(openBtn, bDel);

      const info = document.createElement('div');
      info.className = 'project-info';

      const nm = document.createElement('div');
      nm.className = 'project-name';
      nm.textContent = p.name || t('untitled');

      const st = projectStats(p);
      const meta1 = document.createElement('div');
      meta1.className = 'project-meta';
      meta1.textContent = templateLabel(p.template) + ' · ' + t('projectMeta', { s: st.sheets, c: st.chars });
      const meta2 = document.createElement('div');
      meta2.className = 'project-meta';
      meta2.style.marginTop = '0';
      meta2.textContent = formatDate(p.updatedAt);

      info.append(nm, meta1, meta2);

      const acts = document.createElement('div');
      acts.className = 'project-actions';

      const bEdit = document.createElement('button');
      bEdit.type = 'button';
      bEdit.dataset.act = 'edit';
      bEdit.textContent = t('coverBtn');
      bEdit.addEventListener('click', () => openDialog(p));

      acts.append(bEdit);
      card.append(coverWrap, info, acts);
      projectGrid.appendChild(card);
    }
  }

  function deleteProject(p) {
    if (!window.confirm(t('confirmDelProject', { name: p.name }))) return;
    deletedMap[p.id] = Date.now(); // надгробие, чтобы удаление разошлось на другие устройства
    projects = projects.filter((x) => x.id !== p.id);
    saveProjectsNow();
    renderHub();
  }

  function openProject(p) {
    activeProject = p;
    hubVisible = false;
    hub.classList.remove('show');
    projectDialog.classList.remove('open');
    projectDialog.setAttribute('aria-hidden', 'true');
    closePanel();
    projectLabelEl.textContent = p.name;
    loadProjectTextSettings(p);
    let migrated = false;
    if (!Array.isArray(p.pages)) {
      const g = computeGeometry(geo ? geo.pw : 760);
      ensureProjectPages(p, g);
      migrated = true;
    }
    if (!p.pages.length) {
      curPage = -1;
      ta.value = '';
      prevValue = '';
      strikeRanges = [];
      ta.disabled = true;
      stage.classList.add('no-sheet');
    } else {
      curPage = p.pages.length - 1;
      const pg = p.pages[curPage];
      ta.disabled = false;
      ta.value = pg.text || '';
      prevValue = ta.value;
      loadPageStrikes(pg);
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
      stage.classList.remove('no-sheet');
    }
    applyFontStyle();
    syncFontControls();
    syncRuleControls();
    curLine = 0;
    lastCompleted = -1;
    lastRailSig = null;
    lastRailPages = [];
    layout = null;
    if (migrated) {
      p.updatedAt = Date.now();
      scheduleSave();
    }

    resize();
    ensureAudio();
    if (curPage >= 0) ta.focus({ preventScroll: true });
  }

  function backToHub() {
    flushActiveProject();
    activeProject = null;
    hubVisible = true;
    closePanel();
    ta.blur();
    renderHub();
    hub.classList.add('show');
    hub.scrollTop = 0;
  }

  /* ---------- диалог проекта ---------- */

  function updateTemplateHint() {
    if (dlgTemplateHint) dlgTemplateHint.textContent = templateDesc(dlgTemplate);
  }

  function refreshDlgPreview() {
    const title = projectNameEl.value.trim() || t('newProject');
    dlgCoverTitle.textContent = title;
    applyCoverStyleToEl(dlgCoverEl, dlgCover);
    applyStampToEl(dlgCoverStamp, dlgStatus);
    coverPresetsEl.querySelectorAll('.preset-swatch').forEach((b) => {
      b.classList.toggle('active', dlgCover.type === 'preset' && b.dataset.preset === (COVER_PRESETS.includes(dlgCover.preset) ? dlgCover.preset : 'paper'));
    });
    coverRemoveEl.style.display = (dlgCover.type === 'image' && dlgCover.image) ? '' : 'none';
    updateTemplateHint();
  }

  function showDialog() {
    refreshDlgPreview();
    projectDialog.classList.add('open');
    projectDialog.setAttribute('aria-hidden', 'false');
    setTimeout(() => { try { projectNameEl.focus(); projectNameEl.select(); } catch (e) {} }, 30);
  }

  function openCreateDialog() {
    editingId = null;
    dlgTemplate = 'free';
    if (dlgTemplateEl) dlgTemplateEl.value = 'free';
    if (dlgTemplateRow) dlgTemplateRow.style.display = '';
    if (dlgTemplateInfo) dlgTemplateInfo.style.display = 'none';
    dlgCover = { type: 'preset', preset: PROJECT_TEMPLATES[dlgTemplate].cover, image: '' };
    dlgStatus = 'new';
    if (dlgStatusEl) dlgStatusEl.value = 'new';
    projectNameEl.value = '';
    dlgTitle.textContent = t('newProject');
    dlgSaveEl.textContent = t('createBtn');
    showDialog();
  }

  function openDialog(p) {
    editingId = p.id;
    const c = p.cover || {};
    dlgCover = {
      type: c.type === 'image' && c.image ? 'image' : 'preset',
      preset: COVER_PRESETS.includes(c.preset) ? c.preset : 'paper',
      image: c.image || '',
    };
    dlgStatus = PROJECT_STATUSES.includes(p.status) ? p.status : 'new';
    if (dlgStatusEl) dlgStatusEl.value = dlgStatus;
    dlgTemplate = templateId(p.template);
    if (dlgTemplateRow) dlgTemplateRow.style.display = 'none'; // шаблон задаётся только при создании
    if (dlgTemplateInfo) dlgTemplateInfo.style.display = '';
    if (dlgTemplateValue) dlgTemplateValue.textContent = templateLabel(dlgTemplate) + ' — ' + templateDesc(dlgTemplate);
    projectNameEl.value = p.name || '';
    dlgTitle.textContent = t('editProject');
    dlgSaveEl.textContent = t('saveBtn');
    showDialog();
  }

  if (dlgStatusEl) dlgStatusEl.addEventListener('change', () => {
    dlgStatus = PROJECT_STATUSES.includes(dlgStatusEl.value) ? dlgStatusEl.value : 'new';
    refreshDlgPreview();
  });

  if (dlgTemplateEl) dlgTemplateEl.addEventListener('change', () => {
    dlgTemplate = templateId(dlgTemplateEl.value);
    // шаблон сразу подставляет обложку (если не загружено своё фото)
    if (dlgCover.type !== 'image') {
      dlgCover.type = 'preset';
      dlgCover.preset = PROJECT_TEMPLATES[dlgTemplate].cover;
    }
    refreshDlgPreview();
  });

  function closeDialog() {
    projectDialog.classList.remove('open');
    projectDialog.setAttribute('aria-hidden', 'true');
    editingId = null;
  }

  function saveDialog() {
    const name = projectNameEl.value.trim() || t('newProject');
    const now = Date.now();
    const cover = {
      type: dlgCover.type === 'image' && dlgCover.image ? 'image' : 'preset',
      preset: COVER_PRESETS.includes(dlgCover.preset) ? dlgCover.preset : 'paper',
      image: dlgCover.type === 'image' && dlgCover.image ? dlgCover.image : '',
    };

    if (editingId) {
      const p = projects.find((x) => x.id === editingId);
      if (p) {
        p.name = name;
        p.cover = cover;
        p.status = PROJECT_STATUSES.includes(dlgStatus) ? dlgStatus : 'new';
        p.updatedAt = now;
        if (activeProject && activeProject.id === p.id) projectLabelEl.textContent = name;
        saveProjectsNow();
      }
      closeDialog();
      renderHub();
      return;
    }

    const p = {
      id: 'p' + now.toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      text: '',
      pages: [emptyPageObj()],
      cover,
      notes: [],
      status: PROJECT_STATUSES.includes(dlgStatus) ? dlgStatus : 'new',
      template: templateId(dlgTemplate),
      font: templateFont(dlgTemplate),
      rules: templateRules(dlgTemplate),
      layout: templateLayout(dlgTemplate),
      createdAt: now,
      updatedAt: now,
    };
    projects.push(p);
    saveProjectsNow();
    closeDialog();
    renderHub();
    openProject(p);
  }

  newProjectBtn.addEventListener('click', openCreateDialog);
  newProjectBtn2.addEventListener('click', openCreateDialog);
  dlgCancel.addEventListener('click', closeDialog);
  dlgSaveEl.addEventListener('click', saveDialog);
  projectDialog.addEventListener('click', (e) => { if (e.target === projectDialog) closeDialog(); });
  projectNameEl.addEventListener('input', refreshDlgPreview);
  projectNameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveDialog(); }
  });

  coverPresetsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.preset-swatch');
    if (!b) return;
    dlgCover.preset = b.dataset.preset;
    dlgCover.type = 'preset';
    dlgCover.image = '';
    refreshDlgPreview();
  });

  coverRemoveEl.addEventListener('click', () => {
    dlgCover.type = 'preset';
    dlgCover.image = '';
    refreshDlgPreview();
  });

  coverFileEl.addEventListener('change', () => {
    const file = coverFileEl.files && coverFileEl.files[0];
    coverFileEl.value = '';
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxW = 720, maxH = 960;
          const sc = Math.min(1, maxW / img.width, maxH / img.height);
          const w = Math.max(1, Math.round(img.width * sc));
          const h = Math.max(1, Math.round(img.height * sc));
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          dlgCover.type = 'image';
          dlgCover.image = cv.toDataURL('image/jpeg', 0.82);
          refreshDlgPreview();
        } catch (err) {
          console.warn('Не удалось обработать изображение', err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  backToHubBtn.addEventListener('click', backToHub);
  window.addEventListener('pagehide', flushActiveProject);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushActiveProject();
    else if (hasRemoteSync() && !syncRunning) syncNow();
  });

  /* ---------- окно синхронизации ---------- */

  const syncDialog = $('syncDialog');
  const syncBtn = $('syncBtn');
  const syncCancel = $('syncCancel');
  const syncSave = $('syncSave');
  const syncDisable = $('syncDisable');
  const syncUrlEl = $('syncUrl');
  const syncTokenEl = $('syncToken');
  const syncStatusEl = $('syncStatus');
  const syncPcInfoEl = $('syncPcInfo');
  const syncPcAddrEl = $('syncPcAddr');
  const syncPcTokenEl = $('syncPcToken');
  const syncRemoteHintEl = $('syncRemoteHint');

  function refreshSyncStatusUi() {
    if (!syncStatusEl) return;
    let text;
    if (syncRunning) text = t('syncNowTxt');
    else if (hasRemoteSync()) {
      if (lastSyncError) text = t('syncError', { e: lastSyncError });
      else if (lastSyncAt) text = t('syncDone', { d: formatDate(lastSyncAt) });
      else text = t('syncNever');
    } else {
      text = IS_APP ? t('syncNotConfiguredApp') : t('syncNotConfiguredBrowser');
    }
    syncStatusEl.textContent = text;
    syncStatusEl.classList.toggle('error', !!lastSyncError && !syncRunning);
    if (syncBtn) syncBtn.title = text;
  }

  function closeSyncDialog() {
    syncDialog.classList.remove('open');
    syncDialog.setAttribute('aria-hidden', 'true');
  }

  function openSyncDialog() {
    syncUrlEl.value = remoteCfg.url || '';
    syncTokenEl.value = remoteCfg.token || '';
    syncDisable.style.display = hasRemoteSync() ? '' : 'none';
    syncPcInfoEl.style.display = 'none';
    syncRemoteHintEl.textContent = IS_APP ? t('syncHintApp') : t('syncHintPc');
    refreshSyncStatusUi();
    syncDialog.classList.add('open');
    syncDialog.setAttribute('aria-hidden', 'false');
    if (serverMode && !IS_APP && API_SYNC_INFO) {
      fetchJsonWithTimeout(API_SYNC_INFO, {}, 2000).then((info) => {
        if (info && info.ok) {
          const ips = Array.isArray(info.ips) ? info.ips : [];
          syncPcAddrEl.textContent = ips.length ? ips.map((ip) => ip + ':' + info.port).join(' или ') : ('127.0.0.1:' + info.port);
          syncPcTokenEl.textContent = info.token || '—';
          syncPcInfoEl.style.display = '';
        }
      }).catch(() => {});
    }
  }

  async function saveSyncFromDialog() {
    remoteCfg = { url: normalizeSyncUrl(syncUrlEl.value), token: syncTokenEl.value.trim() };
    saveSyncCfg();
    lastSyncError = '';
    lastSyncAt = 0;
    syncDisable.style.display = hasRemoteSync() ? '' : 'none';
    if (!hasRemoteSync()) { refreshSyncStatusUi(); return; }
    await syncNow();
  }

  syncBtn.addEventListener('click', () => { openSyncDialog(); });
  syncCancel.addEventListener('click', closeSyncDialog);
  syncDialog.addEventListener('click', (e) => { if (e.target === syncDialog) closeSyncDialog(); });
  syncSave.addEventListener('click', () => { saveSyncFromDialog(); });
  syncDisable.addEventListener('click', () => {
    remoteCfg = { url: '', token: '' };
    saveSyncCfg();
    syncUrlEl.value = '';
    syncTokenEl.value = '';
    syncDisable.style.display = 'none';
    lastSyncAt = 0;
    lastSyncError = '';
    refreshSyncStatusUi();
  });
  syncUrlEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveSyncFromDialog(); } });
  syncTokenEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveSyncFromDialog(); } });

  // Esc в диалогах
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (updateDialog && updateDialog.classList.contains('open')) { e.preventDefault(); closeUpdateDialog(true); return; }
    if (!hubVisible) return;
    if (appSettingsDialog && appSettingsDialog.classList.contains('open')) { e.preventDefault(); closeAppSettings(); return; }
    if (syncDialog.classList.contains('open')) { e.preventDefault(); closeSyncDialog(); return; }
    if (projectDialog.classList.contains('open')) { e.preventDefault(); closeDialog(); }
  });

  /* ============================================================
     ПАНЕЛЬ НАСТРОЕК: ШРИФТ И ЛИНЕЙКА
     ============================================================ */

  const panel = $('settingsPanel');
  const panelClose = $('panelClose');
  const printBtn = $('printBtn');
  const tabButtons = Array.from(panel.querySelectorAll('.rp-tab'));
  const fontSection = $('fontSection');
  const rulesSection = $('rulesSection');
  const themeGrid = $('themeGrid');

  const fontFamilyEl = $('fontFamily');
  const fontScaleEl = $('fontScale');
  const fontWeightEl = $('fontWeight');
  const inkColorsEl = $('inkColors');
  const inkColorEl = $('inkColor');
  const fontRoughEl = $('fontRough');
  const fontSpellEl = $('fontSpell');
  const fontResetEl = $('fontReset');

  const ruleOnEl = $('ruleOn');
  const ruleFieldsEl = $('ruleFields');
  const ruleTypeEl = $('ruleType');
  const ruleStepEl = $('ruleStep');
  const ruleColorsEl = $('ruleColors');
  const ruleColorEl = $('ruleColor');
  const ruleOpacityEl = $('ruleOpacity');
  const ruleOpacityValEl = $('ruleOpacityVal');
  const ruleWidthEl = $('ruleWidth');
  const marginOnEl = $('marginOn');
  const ruleResetEl = $('ruleReset');

  let panelTab = null;

  function setPanelTab(tab) {
    panelTab = tab;
    tabButtons.forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    fontSection.classList.toggle('active', tab === 'font');
    rulesSection.classList.toggle('active', tab === 'rules');
  }

  function panelIsOpen() { return panel.classList.contains('open'); }

  function openPanel(tab) {
    if (panelIsOpen()) { closePanel(); return; }
    setPanelTab(tab || panelTab || 'font');
    panel.classList.add('open');
    printBtn.setAttribute('aria-expanded', 'true');
  }

  function closePanel() {
    if (!panelIsOpen()) return;
    panel.classList.remove('open');
    printBtn.setAttribute('aria-expanded', 'false');
  }

  function renderThemeGrid() {
    if (!themeGrid) return;
    themeGrid.innerHTML = '';
    for (const id of Object.keys(THEMES)) {
      const t = THEMES[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme-card' + (id === themeId ? ' active' : '');
      b.dataset.theme = id;

      const prev = document.createElement('div');
      prev.className = 'theme-prev';
      const miniPaper = document.createElement('span');
      miniPaper.className = 'tp-paper';
      const miniMach = document.createElement('span');
      miniMach.className = 'tp-mach';
      if (id === 'cyber') {
        prev.style.background = 'radial-gradient(ellipse at 55% 30%, #1a3a7a 0%, #0a1230 55%, #03050f 100%)';
        miniPaper.style.background = 'linear-gradient(180deg, #f7fdff, #dcefff)';
        miniMach.style.background = 'linear-gradient(90deg, #4ff0ff, #ff4bd8 55%, #7b3cff)';
      } else {
        prev.style.background = 'linear-gradient(145deg, ' + t.desk + ' 0%, ' + t.desk + ' 45%, #000 150%)';
        miniPaper.style.background = t.paper;
        miniMach.style.background = t.machine;
      }
      prev.append(miniPaper, miniMach);

      const nm = document.createElement('div');
      nm.className = 'theme-name';
      nm.textContent = (lang === 'en' && THEME_EN[id]) ? THEME_EN[id].name : t.name;
      const ds = document.createElement('div');
      ds.className = 'theme-desc';
      const descText = (lang === 'en' && THEME_EN[id]) ? THEME_EN[id].desc : t.desc;
      ds.textContent = descText;
      b.title = descText;

      b.append(prev, nm, ds);
      b.addEventListener('click', () => selectTheme(id));
      themeGrid.appendChild(b);
    }
  }

  function selectTheme(id) {
    if (!THEMES[id] || themeId === id) return;
    applyTheme(id);
    storeSet(THEME_KEY, id);
    scheduleAppSettingsSave();
    renderThemeGrid();
    refreshThumbsOnly();
  }

  function syncFontControls() {
    fontFamilyEl.value = fontCfg.family;
    fontScaleEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', Number(b.dataset.scale) === fontCfg.scale));
    fontWeightEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', Number(b.dataset.weight) === fontCfg.weight));
    inkColorsEl.querySelectorAll('.swatch[data-color]').forEach((b) => b.classList.toggle('active', b.dataset.color.toLowerCase() === fontCfg.color.toLowerCase()));
    inkColorEl.value = fontCfg.color;
    fontRoughEl.checked = fontCfg.rough;
    if (fontSpellEl) fontSpellEl.checked = fontCfg.spell !== false;
  }

  function syncRuleControls() {
    ruleOnEl.checked = ruleCfg.on;
    ruleFieldsEl.classList.toggle('disabled', !ruleCfg.on);
    ruleTypeEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.type === ruleCfg.type));
    ruleStepEl.value = String(ruleCfg.step);
    ruleWidthEl.value = String(ruleCfg.width);
    const pct = Math.round(ruleCfg.opacity * 100);
    ruleOpacityEl.value = String(pct);
    ruleOpacityValEl.textContent = pct + '%';
    ruleColorEl.value = ruleCfg.color;
    ruleColorsEl.querySelectorAll('.swatch[data-color]').forEach((b) => b.classList.toggle('active', b.dataset.color.toLowerCase() === ruleCfg.color.toLowerCase()));
    marginOnEl.checked = ruleCfg.margin;
  }

  let fontRaf = 0;
  function onFontChanged(layoutAffecting) {
    persistProjectTextSettings();
    syncFontControls();
    applyFontStyle();
    if (layoutAffecting) {
      if (fontRaf) cancelAnimationFrame(fontRaf);
      fontRaf = requestAnimationFrame(() => {
        fontRaf = 0;
        resize(); // пересчёт кегля, колонок и разбивки на страницы + render()
        refreshThumbsOnly();
      });
    } else {
      render({ noAnim: true, silent: true });
      refreshThumbsOnly();
    }
  }

  function onRulesChanged() {
    persistProjectTextSettings();
    syncRuleControls();
    applyPaperStyle();
    refreshThumbsOnly();
  }

  tabButtons.forEach((b) => b.addEventListener('click', () => setPanelTab(b.dataset.tab)));

  panelClose.addEventListener('mousedown', (e) => e.preventDefault());
  panelClose.addEventListener('click', () => { closePanel(); ta.focus({ preventScroll: true }); });

  printBtn.addEventListener('mousedown', (e) => e.preventDefault());
  printBtn.addEventListener('click', () => { ensureAudio(); openPanel(); });

  // шрифт
  fontFamilyEl.addEventListener('change', () => { fontCfg.family = fontFamilyEl.value; onFontChanged(true); });
  fontScaleEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-scale]');
    if (!b) return;
    fontCfg.scale = Number(b.dataset.scale);
    onFontChanged(true);
  });
  fontWeightEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-weight]');
    if (!b) return;
    fontCfg.weight = Number(b.dataset.weight);
    onFontChanged(true);
  });
  inkColorsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.swatch[data-color]');
    if (!b) return;
    fontCfg.color = b.dataset.color;
    onFontChanged(false);
  });
  inkColorEl.addEventListener('input', () => {
    fontCfg.color = inkColorEl.value;
    persistProjectTextSettings();
    stage.style.setProperty('--ink-color', fontCfg.color);
    syncFontControls();
  });
  inkColorEl.addEventListener('change', () => { onFontChanged(false); });
  fontRoughEl.addEventListener('change', () => { fontCfg.rough = fontRoughEl.checked; onFontChanged(false); });
  if (fontSpellEl) fontSpellEl.addEventListener('change', () => {
    fontCfg.spell = fontSpellEl.checked;
    persistProjectTextSettings();
    syncFontControls();
    if (fontCfg.spell) ensureSpell();
    else clearSpellMarks();
    scheduleSpellCheck(30);
  });
  fontResetEl.addEventListener('click', () => { Object.assign(fontCfg, FONT_DEFAULTS); onFontChanged(true); });

  // линейка
  ruleOnEl.addEventListener('change', () => { ruleCfg.on = ruleOnEl.checked; onRulesChanged(); });
  ruleTypeEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-type]');
    if (!b) return;
    ruleCfg.type = b.dataset.type;
    onRulesChanged();
  });
  ruleStepEl.addEventListener('change', () => { ruleCfg.step = Number(ruleStepEl.value); onRulesChanged(); });
  ruleWidthEl.addEventListener('change', () => { ruleCfg.width = Number(ruleWidthEl.value); onRulesChanged(); });
  ruleColorsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.swatch[data-color]');
    if (!b) return;
    ruleCfg.color = b.dataset.color;
    onRulesChanged();
  });
  ruleColorEl.addEventListener('input', () => {
    ruleCfg.color = ruleColorEl.value;
    persistProjectTextSettings();
    syncRuleControls();
    applyPaperStyle();
  });
  ruleColorEl.addEventListener('change', () => { syncRuleControls(); applyPaperStyle(); refreshThumbsOnly(); });
  ruleOpacityEl.addEventListener('input', () => {
    ruleCfg.opacity = Number(ruleOpacityEl.value) / 100;
    ruleOpacityValEl.textContent = Math.round(ruleCfg.opacity * 100) + '%';
    persistProjectTextSettings();
    applyPaperStyle();
  });
  ruleOpacityEl.addEventListener('change', () => { syncRuleControls(); applyPaperStyle(); refreshThumbsOnly(); });
  marginOnEl.addEventListener('change', () => { ruleCfg.margin = marginOnEl.checked; onRulesChanged(); });
  ruleResetEl.addEventListener('click', () => { Object.assign(ruleCfg, RULE_DEFAULTS); onRulesChanged(); });

  /* ============================================================
     НАСТРОЙКИ ПРИЛОЖЕНИЯ: ЯЗЫК, ОСВЕЩЕНИЕ, ЗВУК
     ============================================================ */

  const lightingEl = $('lighting');
  const appSettingsDialog = $('appSettingsDialog');
  const appSettingsBtn = $('appSettingsBtn');
  const appSettingsClose = $('appSettingsClose');
  const langSegEl = $('langSeg');
  const lightGrid = $('lightGrid');
  const lightIntensityEl = $('lightIntensity');
  const lightIntensityValEl = $('lightIntensityVal');
  const lightIntensityRow = $('lightIntensityRow');
  const appSoundOnEl = $('appSoundOn');

  function applyLighting() {
    if (!lightingEl) return;
    const i = Math.max(0, Math.min(1, Number(lightCfg.intensity) || 0));
    const m = lightCfg.mode;
    let bg = 'none';
    if (m === 'day' && i > 0) {
      bg = 'radial-gradient(ellipse 80% 70% at 68% 0%, rgba(205,228,255,' + (0.28 * i).toFixed(3) + ') 0%, rgba(205,228,255,0) 62%), linear-gradient(180deg, rgba(200,225,255,' + (0.10 * i).toFixed(3) + ') 0%, rgba(0,0,0,0) 55%)';
    } else if (m === 'lamp' && i > 0) {
      bg = 'radial-gradient(ellipse 46% 42% at 28% 0%, rgba(255,196,120,' + (0.50 * i).toFixed(3) + ') 0%, rgba(255,196,120,0) 70%), radial-gradient(ellipse 50% 45% at 78% 0%, rgba(255,205,140,' + (0.20 * i).toFixed(3) + ') 0%, rgba(255,205,140,0) 70%), radial-gradient(ellipse 85% 80% at 45% 45%, rgba(0,0,0,0) 45%, rgba(8,5,3,' + (0.45 * i).toFixed(3) + ') 100%)';
    } else if (m === 'night' && i > 0) {
      bg = 'radial-gradient(ellipse 38% 32% at 50% 34%, rgba(255,188,112,' + (0.32 * i).toFixed(3) + ') 0%, rgba(255,188,112,0) 70%), linear-gradient(180deg, rgba(6,10,28,' + (0.35 * i).toFixed(3) + ') 0%, rgba(2,4,12,' + (0.62 * i).toFixed(3) + ') 100%)';
    }
    lightingEl.style.background = bg;
  }

  function updateLightControls() {
    if (!lightIntensityEl) return;
    const pct = Math.round(lightCfg.intensity * 100);
    lightIntensityEl.value = String(pct);
    lightIntensityValEl.textContent = pct + '%';
    const off = lightCfg.mode === 'off';
    lightIntensityEl.disabled = off;
    if (lightIntensityRow) lightIntensityRow.style.opacity = off ? '0.45' : '';
  }

  function renderLightGrid() {
    if (!lightGrid) return;
    lightGrid.innerHTML = '';
    for (const id of ['off', 'day', 'lamp', 'night']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'light-card' + (lightCfg.mode === id ? ' active' : '');
      b.dataset.light = id;
      const sw = document.createElement('span');
      sw.className = 'light-swatch';
      const nm = document.createElement('span');
      nm.textContent = (LIGHT_MODES[id] && LIGHT_MODES[id][lang]) || LIGHT_MODES[id].ru;
      b.append(sw, nm);
      b.addEventListener('click', () => {
        lightCfg.mode = id;
        saveLightCfg();
        applyLighting();
        renderLightGrid();
      });
      lightGrid.appendChild(b);
    }
    updateLightControls();
  }

  function updateLanguageSeg() {
    if (!langSegEl) return;
    langSegEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.lang === lang));
  }

  function updateSoundUi() {
    if (appSoundOnEl) appSoundOnEl.checked = soundOn;
  }

  function refreshDynamicUiForLanguage() {
    updateLanguageSeg();
    renderThemeGrid();
    renderLightGrid();
    updateSoundUi();
    refreshUpdateStatusUi();
    refreshUpdateDialogUi();
    applyRailCollapsed();
    updateTimerUi();
    refreshSyncStatusUi();
    if (projectDialog.classList.contains('open')) {
      dlgTitle.textContent = editingId ? t('editProject') : t('newProject');
      dlgSaveEl.textContent = editingId ? t('saveBtn') : t('createBtn');
      if (editingId && dlgTemplateValue) dlgTemplateValue.textContent = templateLabel(dlgTemplate) + ' — ' + templateDesc(dlgTemplate);
    }
    refreshDlgPreview();
    if (syncDialog.classList.contains('open')) {
      syncRemoteHintEl.textContent = IS_APP ? t('syncHintApp') : t('syncHintPc');
    }
    if (layout) { refreshThumbsOnly(); updateRail(); }
    renderHub();
  }

  function setLanguage(newLang) {
    lang = (newLang === 'en') ? 'en' : 'ru';
    storeSet(LANG_KEY, lang);
    scheduleAppSettingsSave();
    applyStaticTranslations();
    refreshDynamicUiForLanguage();
  }

  function openAppSettings() {
    closePanel();
    closeTimerPanel();
    updateLanguageSeg();
    renderThemeGrid();
    renderLightGrid();
    updateSoundUi();
    refreshUpdateStatusUi();
    appSettingsDialog.classList.add('open');
    appSettingsDialog.setAttribute('aria-hidden', 'false');
  }

  function closeAppSettings() {
    if (!appSettingsDialog) return;
    appSettingsDialog.classList.remove('open');
    appSettingsDialog.setAttribute('aria-hidden', 'true');
    if (!hubVisible) ta.focus({ preventScroll: true });
  }

  if (appSettingsBtn) appSettingsBtn.addEventListener('click', openAppSettings);
  if (appSettingsClose) appSettingsClose.addEventListener('click', closeAppSettings);
  if (appSettingsDialog) appSettingsDialog.addEventListener('click', (e) => { if (e.target === appSettingsDialog) closeAppSettings(); });
  if (langSegEl) langSegEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-lang]');
    if (!b || b.dataset.lang === lang) return;
    setLanguage(b.dataset.lang);
  });
  if (lightIntensityEl) {
    lightIntensityEl.addEventListener('input', () => {
      lightCfg.intensity = Math.max(0.1, Math.min(1, Number(lightIntensityEl.value) / 100));
      lightIntensityValEl.textContent = Math.round(lightCfg.intensity * 100) + '%';
      applyLighting();
    });
    lightIntensityEl.addEventListener('change', saveLightCfg);
  }
  if (appSoundOnEl) appSoundOnEl.addEventListener('change', () => {
    soundOn = appSoundOnEl.checked;
    saveSoundOn();
    scheduleAppSettingsSave();
    updateSoundUi();
    if (soundOn) { ensureAudio(); playTypeKey('char', 0.9); }
  });

  /* ============================================================
     ОБНОВЛЕНИЯ ИЗ РЕПОЗИТОРИЯ GITHUB
     ============================================================ */

  const UPDATE_API_URL = 'https://api.github.com/repos/' + APP_RELEASE_REPO + '/releases/latest';
  const UPDATE_DISMISSED_KEY = 'typewriter.updateDismissed.v1';
  const updateDialog = $('updateDialog');
  const updateStatusEl = $('updateStatus');
  const updateCheckBtn = $('updateCheckBtn');
  const updateKickerEl = $('updateKicker');
  const updateTitleEl = $('updateTitle');
  const updateTextEl = $('updateText');
  const updateCurrentEl = $('updateCurrent');
  const updateLatestEl = $('updateLatest');
  const updateFileEl = $('updateFile');
  const updateLaterBtn = $('updateLater');
  const updateDownloadBtn = $('updateDownload');

  const updateState = {
    checking: false,
    checked: false,
    error: '',
    latestVersion: '',
    release: null,
    dismissedVersion: '',
  };
  try { updateState.dismissedVersion = String(storeGet(UPDATE_DISMISSED_KEY) || ''); } catch (e) {}

  function parseVersion(v) {
    const m = /^v?(\d+(?:\.\d+)*)/i.exec(String(v || '').trim());
    if (!m) return null;
    return m[1].split('.').map((x) => Number(x));
  }

  function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return 0;
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const x = pa[i] || 0;
      const y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function normalizeVersionLabel(v) {
    const p = parseVersion(v);
    return p ? p.join('.') : String(v || '').trim();
  }

  function formatUpdateSize(bytes) {
    const n = Number(bytes);
    if (!isFinite(n) || n <= 0) return '';
    const mb = n / 1048576;
    let s = mb >= 100 ? mb.toFixed(1) : mb.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    if (lang !== 'en') s = s.replace('.', ',');
    return s + ' ' + t('updateSizeMb');
  }

  function updateDownloadTarget(rel) {
    const assets = (rel && Array.isArray(rel.assets)) ? rel.assets : [];
    const html = (rel && typeof rel.html_url === 'string') ? rel.html_url : '';
    const pick = (re) => assets.find((a) => a && typeof a.browser_download_url === 'string' && re.test(String(a.name || ''))) || null;
    const ua = String(navigator.userAgent || '');
    let asset = null;
    if (window.AndroidBridge || /Android/i.test(ua)) {
      asset = pick(/\.apk$/i);
    } else if (/Windows/i.test(ua)) {
      asset = pick(/Setup.*\.exe$/i) || pick(/\.exe$/i) || pick(/windows.*\.zip$/i);
    }
    if (asset && /^https:\/\//i.test(asset.browser_download_url)) {
      return { url: asset.browser_download_url, name: String(asset.name || ''), size: Number(asset.size) || 0, page: false };
    }
    if (/^https:\/\//i.test(html)) return { url: html, name: '', size: 0, page: true };
    return null;
  }

  function openExternalUrl(url) {
    const safe = String(url || '').trim();
    if (!/^https?:\/\//i.test(safe)) return false;
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.openExternal === 'function') {
        window.AndroidBridge.openExternal(safe);
        return true;
      }
    } catch (e) {}
    try {
      const a = document.createElement('a');
      a.href = safe;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { a.remove(); } catch (e) {} }, 0);
      return true;
    } catch (e) {
      return false;
    }
  }

  // В Android-приложении GET идёт через нативный мост (WebView из file:// не всегда пускает fetch)
  function nativeHttpGet(url) {
    return new Promise((resolve, reject) => {
      try {
        const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        window.AndroidBridge.startHttpGet(id, url);
        const t0 = Date.now();
        const iv = setInterval(() => {
          let res = '';
          try { res = window.AndroidBridge.pollSync(id); } catch (e) { res = ''; }
          if (res) {
            clearInterval(iv);
            if (res.slice(0, 3) === 'OK\n') {
              try { resolve(JSON.parse(res.slice(3))); } catch (e) { reject(new Error('bad json')); }
            } else if (res.slice(0, 2) === 'E:') {
              const msg = res.slice(2);
              const m = /HTTP (\d+)/.exec(msg);
              const err = new Error(m ? ('HTTP ' + m[1]) : msg);
              if (m) err.status = Number(m[1]);
              reject(err);
            } else {
              reject(new Error('native http error'));
            }
          } else if (Date.now() - t0 > 22000) {
            clearInterval(iv);
            reject(new Error('abort timeout'));
          }
        }, 120);
      } catch (e) {
        reject(e);
      }
    });
  }

  function fetchLatestRelease() {
    if (window.AndroidBridge && typeof window.AndroidBridge.startHttpGet === 'function') {
      return nativeHttpGet(UPDATE_API_URL);
    }
    return fetchJsonWithTimeout(UPDATE_API_URL, {
      headers: { 'Accept': 'application/vnd.github+json' },
    }, 10000);
  }

  function refreshUpdateStatusUi() {
    if (!updateStatusEl) return;
    let text;
    if (updateState.checking) {
      text = t('updateStatusChecking', { v: APP_VERSION });
    } else if (updateState.error) {
      text = t('updateStatusError', { v: APP_VERSION });
    } else if (updateState.checked && updateState.latestVersion && compareVersions(updateState.latestVersion, APP_VERSION) > 0) {
      text = t('updateStatusAvailable', { v: APP_VERSION, new: updateState.latestVersion });
    } else if (updateState.checked) {
      text = t('updateStatusLatest', { v: APP_VERSION });
    } else {
      text = t('updateStatusBase', { v: APP_VERSION });
    }
    updateStatusEl.textContent = text;
    updateStatusEl.classList.toggle('error', !!updateState.error && !updateState.checking);
    if (updateCheckBtn) {
      updateCheckBtn.disabled = updateState.checking;
      updateCheckBtn.textContent = updateState.checking ? t('updateCheckingBtn') : t('updateCheckBtn');
    }
  }

  function refreshUpdateDialogUi() {
    if (!updateDialog || !updateDialog.classList.contains('open') || !updateState.release) return;
    const rel = updateState.release;
    const latest = updateState.latestVersion || normalizeVersionLabel(rel.tag_name);
    const target = updateDownloadTarget(rel);
    if (updateKickerEl) updateKickerEl.textContent = t('updateModalKicker');
    if (updateTitleEl) updateTitleEl.textContent = t('updateModalTitle');
    if (updateTextEl) updateTextEl.textContent = t('updateModalText', { v: latest });
    if (updateCurrentEl) updateCurrentEl.textContent = APP_VERSION;
    if (updateLatestEl) updateLatestEl.textContent = latest;
    if (updateFileEl) {
      if (target && !target.page && target.name) {
        const sizeTxt = target.size ? formatUpdateSize(target.size) : '';
        updateFileEl.textContent = sizeTxt
          ? t('updateFileInfo', { name: target.name, size: sizeTxt })
          : target.name;
      } else {
        updateFileEl.textContent = t('updateFilePage');
      }
      updateFileEl.style.display = '';
    }
    if (updateLaterBtn) updateLaterBtn.textContent = t('updateLater');
    if (updateDownloadBtn) updateDownloadBtn.textContent = t('updateDownload');
  }

  function openUpdateDialog(rel, latest) {
    if (!updateDialog) return;
    updateState.release = rel;
    updateState.latestVersion = latest;
    updateDialog.classList.add('open');
    updateDialog.setAttribute('aria-hidden', 'false');
    refreshUpdateDialogUi();
  }

  function closeUpdateDialog(markDismissed) {
    if (!updateDialog) return;
    updateDialog.classList.remove('open');
    updateDialog.setAttribute('aria-hidden', 'true');
    if (markDismissed && updateState.latestVersion) {
      updateState.dismissedVersion = updateState.latestVersion;
      try { storeSet(UPDATE_DISMISSED_KEY, updateState.dismissedVersion); } catch (e) {}
    }
  }

  async function checkForUpdates(auto) {
    if (updateState.checking) return;
    updateState.checking = true;
    updateState.error = '';
    updateState.checked = true;
    refreshUpdateStatusUi();
    try {
      const rel = await fetchLatestRelease();
      if (!rel || typeof rel !== 'object' || !rel.tag_name) throw new Error('bad release');
      const latest = normalizeVersionLabel(rel.tag_name);
      updateState.release = rel;
      updateState.latestVersion = latest;
      updateState.checked = true;
      updateState.checking = false;
      updateState.error = '';
      if (compareVersions(latest, APP_VERSION) > 0) {
        if (!auto || updateState.dismissedVersion !== latest) openUpdateDialog(rel, latest);
      }
      refreshUpdateStatusUi();
    } catch (e) {
      updateState.checking = false;
      updateState.checked = true;
      updateState.error = (e && e.message) || 'error';
      refreshUpdateStatusUi();
    }
  }

  if (updateCheckBtn) updateCheckBtn.addEventListener('click', () => { checkForUpdates(false); });
  if (updateLaterBtn) updateLaterBtn.addEventListener('click', () => closeUpdateDialog(true));
  if (updateDialog) updateDialog.addEventListener('click', (e) => { if (e.target === updateDialog) closeUpdateDialog(true); });
  if (updateDownloadBtn) updateDownloadBtn.addEventListener('click', () => {
    const target = updateDownloadTarget(updateState.release);
    if (!target) return;
    openExternalUrl(target.url);
    closeUpdateDialog(true);
  });
  refreshUpdateStatusUi();

  /* ============================================================
     ЧАСЫ И ТАЙМЕР
     ============================================================ */

  const clockNowEl = $('clockNow');
  const timerChip = $('timerChip');
  const timerShortEl = $('timerShort');
  const timerPanel = $('timerPanel');
  const timerPresetsEl = $('timerPresets');
  const timerMinutesEl = $('timerMinutes');
  const timerStartBtn = $('timerStart');
  const timerRunningBox = $('timerRunningBox');
  const timerBigEl = $('timerBig');
  const timerPauseBtn = $('timerPause');
  const timerResetBtn = $('timerReset');

  let timerState = 'idle'; // idle | running | paused | done
  let timerTotalMs = 0;
  let timerRemainMs = 0;
  let timerEndAt = 0;
  let timerTicker = 0;

  function updateClock() {
    if (!clockNowEl) return;
    try {
      const d = new Date();
      clockNowEl.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) {}
  }
  updateClock();
  setInterval(updateClock, 1000);

  function fmtTimer(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function updateTimerUi() {
    if (!timerChip) return;
    let txt = '00:00';
    if (timerState === 'running' || timerState === 'paused') txt = fmtTimer(timerRemainMs);
    else if (timerState === 'done') txt = t('timerDone');
    else if (timerTotalMs > 0) txt = fmtTimer(timerTotalMs);
    timerShortEl.textContent = txt;
    timerChip.classList.toggle('running', timerState === 'running');
    timerChip.classList.toggle('paused', timerState === 'paused');
    timerChip.classList.toggle('done', timerState === 'done');
    const active = timerState === 'running' || timerState === 'paused';
    timerRunningBox.style.display = active ? '' : 'none';
    if (active) {
      timerBigEl.textContent = fmtTimer(timerRemainMs);
      timerPauseBtn.textContent = timerState === 'running' ? t('timerPause') : t('timerResume');
    }
  }

  function stopTimerTicker() {
    if (timerTicker) { clearInterval(timerTicker); timerTicker = 0; }
  }

  function tickTimer() {
    if (timerState !== 'running') return;
    timerRemainMs = Math.max(0, timerEndAt - Date.now());
    if (timerRemainMs <= 0) {
      timerState = 'done';
      timerRemainMs = 0;
      stopTimerTicker();
      updateTimerUi();
      ensureAudio();
      playBell(0.95);
      setTimeout(() => playBell(0.85), 500);
      return;
    }
    updateTimerUi();
  }

  function startTimer(minutes) {
    const m = Math.max(1, Math.min(180, Math.round(Number(minutes) || 0)));
    if (!m) return;
    timerTotalMs = m * 60000;
    timerRemainMs = timerTotalMs;
    timerEndAt = Date.now() + timerRemainMs;
    timerState = 'running';
    stopTimerTicker();
    timerTicker = setInterval(tickTimer, 250);
    updateTimerUi();
    ensureAudio();
    playClick(0.6, 1.3);
  }

  function toggleTimerPause() {
    if (timerState === 'running') {
      timerRemainMs = Math.max(0, timerEndAt - Date.now());
      timerState = 'paused';
      stopTimerTicker();
      updateTimerUi();
    } else if (timerState === 'paused') {
      timerEndAt = Date.now() + timerRemainMs;
      timerState = 'running';
      stopTimerTicker();
      timerTicker = setInterval(tickTimer, 250);
      updateTimerUi();
    }
  }

  function resetTimer() {
    stopTimerTicker();
    timerState = 'idle';
    timerTotalMs = 0;
    timerRemainMs = 0;
    updateTimerUi();
  }

  function closeTimerPanel() {
    if (!timerPanel) return;
    timerPanel.classList.remove('open');
    timerPanel.setAttribute('aria-hidden', 'true');
  }

  function toggleTimerPanel() {
    const open = !timerPanel.classList.contains('open');
    timerPanel.classList.toggle('open', open);
    timerPanel.setAttribute('aria-hidden', String(!open));
    if (open) updateTimerUi();
  }

  timerChip.addEventListener('click', toggleTimerPanel);
  timerPresetsEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-min]');
    if (!b) return;
    timerMinutesEl.value = b.dataset.min;
    startTimer(b.dataset.min);
  });
  timerStartBtn.addEventListener('click', () => startTimer(timerMinutesEl.value));
  timerMinutesEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); startTimer(timerMinutesEl.value); }
    else if (e.key === 'Escape') { e.preventDefault(); closeTimerPanel(); ta.focus({ preventScroll: true }); }
  });
  timerPauseBtn.addEventListener('click', toggleTimerPause);
  timerResetBtn.addEventListener('click', resetTimer);
  updateTimerUi();

  // Кнопки
  pullBtn.addEventListener('mousedown', (e) => e.preventDefault());
  pullBtn.addEventListener('click', () => { ensureAudio(); pullSheet(); });
  const insertSheetBtn = $('insertSheetBtn');
  if (insertSheetBtn) {
    insertSheetBtn.addEventListener('mousedown', (e) => e.preventDefault());
    insertSheetBtn.addEventListener('click', () => { ensureAudio(); insertSheet(); });
  }

  exportAll.addEventListener('mousedown', (e) => e.preventDefault());
  exportAll.addEventListener('click', () => {
    const idx = exportablePages();
    if (!idx.length || !activeProject) return;
    const entries = idx.map((i) => {
      const pg = activeProject.pages[i] || emptyPageObj();
      const lines = layoutText(pg.text || '', geo.cols, geo.rows, layoutCfg.indent).lines || [];
      return { lines, notes: Array.isArray(pg.notes) ? pg.notes : [], strikes: pg.strikes || [] };
    });
    exportProjectPdf(activeProject, entries, safeFileName(activeProject.name) + '.pdf');
  });

  // Страховка: сцена никогда не должна прокручиваться (фокус на скрытом поле и т.п.)
  stage.addEventListener('scroll', () => {
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
  });

  // Ресайз
  let resizeRaf = 0;
  function scheduleResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      resize();
    });
  }
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if (window.ResizeObserver) new ResizeObserver(scheduleResize).observe(stage);

  // Старт
  async function initApp() {
    preloadSounds();
    await loadServerSettings();
    applyTheme(themeId);
    applyStaticTranslations();
    applyRailCollapsed();
    applyLighting();
    applyFontStyle();
    syncFontControls();
    syncRuleControls();
    renderThemeGrid();
    renderLightGrid();
    updateLanguageSeg();
    updateSoundUi();
    prevValue = ta.value;

    // сначала показываем то, что есть локально, затем сливаем с сервером/облаком
    projects = loadLocalProjects();
    deletedMap = loadDeleted();
    refreshSyncStatusUi();
    renderHub();
    resize();

    await initPersistence();
    renderHub();
    resize();

    // Проверка обновлений из GitHub Releases: не блокирует запуск; при отсутствии сети просто покажет статус в настройках
    setTimeout(() => { checkForUpdates(true); }, 1800);

    // Веб-шрифты могут догрузиться позже — пересчитываем метрики
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        scheduleResize();
        setTimeout(refreshThumbsOnly, 80);
      });
    }
  }
  // Системная кнопка «Назад» в Android-приложении
  window.__handleBack = function () {
    if (updateDialog && updateDialog.classList.contains('open')) { closeUpdateDialog(true); return true; }
    if (appSettingsDialog && appSettingsDialog.classList.contains('open')) { closeAppSettings(); return true; }
    if (confirmDialog.classList.contains('open')) { closeConfirm(); ta.focus({ preventScroll: true }); return true; }
    if (syncDialog.classList.contains('open')) { closeSyncDialog(); return true; }
    if (projectDialog.classList.contains('open')) { closeDialog(); return true; }
    if (timerPanel && timerPanel.classList.contains('open')) { closeTimerPanel(); return true; }
    if (hubVisible) return false;
    if (panelIsOpen()) { closePanel(); ta.focus({ preventScroll: true }); return true; }
    backToHub();
    return true;
  };

  initApp();
})();
