(() => {
  'use strict';

  const STORAGE_KEY = 'cindy_study_log_v1';
  const PASSCODE_KEY = 'cindy_ask_passcode';
  const IDLE_LIMIT_MS = 90 * 1000; // 90 秒无操作自动暂停计时
  const FLUSH_INTERVAL_MS = 10 * 1000; // 每 10 秒落盘一次

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function getDateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function getTimeStr(d = new Date()) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function safeParse(str) {
    try {
      const obj = JSON.parse(str);
      if (obj && typeof obj === 'object' && obj.days && typeof obj.days === 'object') {
        if (!obj.mastery || typeof obj.mastery !== 'object') obj.mastery = {};
        return obj;
      }
    } catch (_) {}
    return { days: {}, mastery: {} };
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? safeParse(raw) : { days: {}, mastery: {} };
    } catch (_) {
      return { days: {}, mastery: {} };
    }
  }

  function save(data) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  function recomputeDayTotal(day) {
    if (!day || !day.items) return 0;
    let sum = 0;
    Object.values(day.items).forEach(it => {
      sum += Math.max(0, Number(it.sec) || 0);
    });
    day.totalSec = sum;
    return sum;
  }

  function ensureDay(data, dateKey) {
    if (!data.days[dateKey]) {
      data.days[dateKey] = { totalSec: 0, items: {}, note: '' };
    }
    if (!data.days[dateKey].items) data.days[dateKey].items = {};
    return data.days[dateKey];
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${pad(m)}:${pad(rem)}`;
    return `${pad(m)}:${pad(rem)}`;
  }

  function formatDuration(sec, concise = false) {
    const s = Math.max(0, Math.floor(sec));
    if (s === 0) return concise ? '0 分钟' : '0 秒';
    if (s < 60) return concise ? '<1 分钟' : `${s} 秒`;
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    if (h === 0) {
      if (s < 180 && !concise) {
        const mm = Math.floor(s / 60);
        const rem = s % 60;
        return rem > 0 ? `${mm} 分 ${rem} 秒` : `${mm} 分钟`;
      }
      return `${Math.max(1, Math.round(s / 60))} 分钟`;
    }
    if (m === 60) return `${h + 1} 小时`;
    return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
  }

  function addManualEntry({ date, title, subject, subjectLabel, minutes, note }) {
    const data = load();
    const dateKey = date || getDateKey();
    const day = ensureDay(data, dateKey);
    const cleanTitle = (title || '').trim() || '线下练习';
    const sec = Math.max(60, Math.round((Number(minutes) || 0) * 60));
    const itemKey = `manual_${subject || 'other'}_${cleanTitle}`;
    const prev = day.items[itemKey];
    if (prev) {
      prev.sec = (Number(prev.sec) || 0) + sec;
      prev.visits = (Number(prev.visits) || 0) + 1;
      prev.lastAt = getTimeStr();
      if (note) prev.note = note.trim();
    } else {
      day.items[itemKey] = {
        title: cleanTitle,
        subject: subject || 'core',
        subjectLabel: subjectLabel || '数学 Core',
        href: '',
        manual: true,
        sec,
        visits: 1,
        lastAt: getTimeStr(),
        note: (note || '').trim(),
      };
    }
    if (note && !day.note) {
      day.note = note.trim();
    }
    recomputeDayTotal(day);
    save(data);
    return data;
  }

  function setDayNote(dateKey, note) {
    const data = load();
    if (!data.days[dateKey]) {
      if (!note.trim()) return data;
      ensureDay(data, dateKey);
    }
    data.days[dateKey].note = (note || '').trim();
    recomputeDayTotal(data.days[dateKey]);
    if (data.days[dateKey].totalSec === 0 && Object.keys(data.days[dateKey].items).length === 0 && !data.days[dateKey].note) {
      delete data.days[dateKey];
    }
    save(data);
    return data;
  }

  function deleteDayItem(dateKey, itemKey) {
    const data = load();
    const day = data.days[dateKey];
    if (!day || !day.items || !day.items[itemKey]) return data;
    delete day.items[itemKey];
    recomputeDayTotal(day);
    if (Object.keys(day.items).length === 0 && !day.note) {
      delete data.days[dateKey];
    }
    save(data);
    return data;
  }

  function mergeData(incoming) {
    const current = load();
    if (!incoming || typeof incoming !== 'object') return current;
    if (incoming.mastery && typeof incoming.mastery === 'object') {
      if (!current.mastery) current.mastery = {};
      Object.entries(incoming.mastery).forEach(([k, v]) => {
        if (v === 'done' || v === 'review') {
          current.mastery[k] = v;
        }
      });
    }
    if (!incoming.days) {
      save(current);
      return current;
    }
    Object.entries(incoming.days).forEach(([dateKey, inDay]) => {
      if (!inDay || typeof inDay !== 'object') return;
      const curDay = ensureDay(current, dateKey);
      if (inDay.note && !curDay.note) curDay.note = String(inDay.note);
      if (inDay.items && typeof inDay.items === 'object') {
        Object.entries(inDay.items).forEach(([itemKey, inItem]) => {
          if (!inItem || typeof inItem !== 'object') return;
          const prev = curDay.items[itemKey];
          if (!prev) {
            curDay.items[itemKey] = { ...inItem };
          } else {
            prev.sec = Math.max(Number(prev.sec) || 0, Number(inItem.sec) || 0);
            prev.visits = Math.max(Number(prev.visits) || 0, Number(inItem.visits) || 0);
            if ((inItem.lastAt || '') > (prev.lastAt || '')) prev.lastAt = inItem.lastAt;
            if (!prev.title && inItem.title) prev.title = inItem.title;
            if (!prev.href && inItem.href) prev.href = inItem.href;
          }
        });
      }
      recomputeDayTotal(curDay);
      if (Object.keys(curDay.items).length === 0 && !curDay.note) {
        delete current.days[dateKey];
      }
    });
    save(current);
    return current;
  }

  function exportJSON() {
    const data = load();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cindy-study-log-${getDateKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function getMastery(id, data = load()) {
    const m = data.mastery && data.mastery[id];
    if (m === 'done' || m === 'review') return m;
    return 'new';
  }

  function setMastery(id, state) {
    const data = load();
    if (!data.mastery) data.mastery = {};
    if (state === 'done' || state === 'review') {
      data.mastery[id] = state;
    } else {
      delete data.mastery[id];
    }
    save(data);
    return data;
  }

  function getProblemStats(id, data = load()) {
    let totalSec = 0;
    let visits = 0;
    let lastDate = '';
    Object.entries(data.days || {}).forEach(([dateKey, day]) => {
      const it = day && day.items && day.items[id];
      if (!it) return;
      totalSec += Number(it.sec) || 0;
      visits += Number(it.visits) || 0;
      if (dateKey > lastDate) lastDate = dateKey;
    });
    return { totalSec, visits, lastDate };
  }

  function getSubjectTotals(data = load()) {
    const totals = { physics: 0, core: 0, m2: 0 };
    Object.values(data.days || {}).forEach(day => {
      if (!day || !day.items) return;
      Object.values(day.items).forEach(it => {
        const s = Number(it.sec) || 0;
        if (it.subject === 'physics' || it.subject === 'core' || it.subject === 'm2') {
          totals[it.subject] += s;
        }
      });
    });
    return totals;
  }

  function getDaySubjectSec(day, subject) {
    if (!day || !day.items) return 0;
    if (!subject || subject === 'all') return Number(day.totalSec) || 0;
    let sum = 0;
    Object.values(day.items).forEach(it => {
      if (it.subject === subject) sum += Number(it.sec) || 0;
    });
    return sum;
  }

  function clearAll() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    return { days: {}, mastery: {} };
  }

  function getStats(data = load()) {
    const todayKey = getDateKey();
    const todaySec = data.days[todayKey] ? (data.days[todayKey].totalSec || 0) : 0;

    let totalSec = 0;
    let activeDays = 0;
    Object.values(data.days).forEach(d => {
      const s = Number(d.totalSec) || 0;
      totalSec += s;
      if (s > 0) activeDays += 1;
    });

    // Streak: count consecutive days backwards ending today (or yesterday if today is empty so streak doesn't look broken in the morning)
    let streak = 0;
    const cursor = new Date();
    cursor.setHours(12, 0, 0, 0);
    if (!((data.days[getDateKey(cursor)] || {}).totalSec > 0)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while ((data.days[getDateKey(cursor)] || {}).totalSec > 0) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    return { todayKey, todaySec, totalSec, activeDays, streak };
  }

  function getSavedPasscode() {
    try { return window.localStorage.getItem(PASSCODE_KEY) || ''; } catch (_) { return ''; }
  }

  function savePasscode(val) {
    try {
      if (val) window.localStorage.setItem(PASSCODE_KEY, val);
      else window.localStorage.removeItem(PASSCODE_KEY);
    } catch (_) {}
  }

  function compressImage(file, maxSide = 1400, quality = 0.82) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('请选择图片文件'));
        return;
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        let { width, height } = img;
        const maxDim = Math.max(width, height);
        if (maxDim > maxSide) {
          const ratio = maxSide / maxDim;
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        let approxBytes = Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
        if (approxBytes > 1.2 * 1024 * 1024) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.65);
          approxBytes = Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
        }
        if (approxBytes > 1.45 * 1024 * 1024) {
          reject(new Error('图片太大，压缩后仍超过 1.4 MB'));
          return;
        }
        resolve({ dataUrl, sizeKB: Math.round(approxBytes / 1024) });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('无法读取这张图片'));
      };
      img.src = url;
    });
  }

  // Expose public API
  window.CindyTracker = {
    STORAGE_KEY,
    PASSCODE_KEY,
    getSavedPasscode,
    savePasscode,
    compressImage,
    load,
    save,
    getDateKey,
    formatDuration,
    formatClock,
    addManualEntry,
    setDayNote,
    deleteDayItem,
    getMastery,
    setMastery,
    getProblemStats,
    getSubjectTotals,
    getDaySubjectSec,
    mergeData,
    exportJSON,
    clearAll,
    getStats,
  };

  // Auto-start tracking if script tag has data-id
  const scriptEl = document.currentScript;
  if (!scriptEl || !scriptEl.dataset || !scriptEl.dataset.id) return;

  const meta = {
    id: scriptEl.dataset.id,
    title: scriptEl.dataset.title || document.title,
    subject: scriptEl.dataset.subject || 'core',
    subjectLabel: scriptEl.dataset.subjectLabel || '数学 Core',
    href: scriptEl.dataset.href || window.location.pathname.split('/').pop(),
  };

  let lastActiveAt = Date.now();
  let unsavedSec = 0;
  let sessionSec = 0;
  let activeDayKey = getDateKey();
  let isPaused = false;

  function recordVisit() {
    const data = load();
    const dayKey = getDateKey();
    activeDayKey = dayKey;
    const day = ensureDay(data, dayKey);
    const prev = day.items[meta.id];
    if (prev) {
      prev.title = meta.title;
      prev.subject = meta.subject;
      prev.subjectLabel = meta.subjectLabel;
      prev.href = meta.href;
      prev.visits = (Number(prev.visits) || 0) + 1;
      prev.lastAt = getTimeStr();
    } else {
      day.items[meta.id] = {
        title: meta.title,
        subject: meta.subject,
        subjectLabel: meta.subjectLabel,
        href: meta.href,
        sec: 0,
        visits: 1,
        lastAt: getTimeStr(),
      };
    }
    recomputeDayTotal(day);
    save(data);
  }

  function flush(forceTime = false) {
    if (unsavedSec <= 0 && !forceTime) return;
    const data = load();
    const nowKey = getDateKey();
    const day = ensureDay(data, nowKey);
    if (!day.items[meta.id]) {
      day.items[meta.id] = {
        title: meta.title,
        subject: meta.subject,
        subjectLabel: meta.subjectLabel,
        href: meta.href,
        sec: 0,
        visits: 1,
        lastAt: getTimeStr(),
      };
    }
    day.items[meta.id].sec = (Number(day.items[meta.id].sec) || 0) + unsavedSec;
    day.items[meta.id].lastAt = getTimeStr();
    unsavedSec = 0;
    activeDayKey = nowKey;
    recomputeDayTotal(day);
    save(data);
  }

  // Subtle floating pill on problem pages
  function mountBadge() {
    const style = document.createElement('style');
    style.textContent = `
      .cindy-trk-pill {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 9999;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        padding: 7px 13px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.92);
        border: 1px solid rgba(24, 24, 27, 0.12);
        box-shadow: 0 6px 20px rgba(24, 24, 27, 0.10);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 12.5px;
        font-weight: 600;
        color: #18181b;
        line-height: 1;
        user-select: none;
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      .cindy-trk-pill a {
        color: #52525b;
        text-decoration: none;
        transition: color 0.15s ease;
      }
      .cindy-trk-pill a:hover {
        color: #18181b;
      }
      .cindy-trk-sep {
        width: 1px;
        height: 12px;
        background: rgba(24, 24, 27, 0.14);
      }
      .cindy-trk-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
        transition: background 0.2s ease, box-shadow 0.2s ease;
      }
      .cindy-trk-pill.paused .cindy-trk-dot {
        background: #a1a1aa;
        box-shadow: none;
      }
      .cindy-trk-time {
        font-variant-numeric: tabular-nums;
        color: #18181b;
        min-width: 38px;
      }
      .cindy-trk-pill.paused .cindy-trk-time {
        color: #71717a;
      }
      .cindy-ask-btn {
        border: none;
        background: transparent;
        color: #18181b;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        padding: 0;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        transition: color 0.15s ease;
      }
      .cindy-ask-btn:hover {
        color: #d97706;
      }
      .cindy-done-btn {
        border: none;
        background: transparent;
        color: #71717a;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        padding: 0;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        transition: color 0.15s ease, transform 0.15s ease;
      }
      .cindy-done-btn:hover {
        color: #059669;
      }
      .cindy-done-btn.is-done {
        color: #059669;
      }
      .cindy-done-btn.pop {
        transform: scale(1.16);
      }
      .cindy-ask-pop {
        position: fixed;
        right: 16px;
        bottom: 58px;
        z-index: 10000;
        width: min(320px, calc(100vw - 24px));
        background: rgba(255, 255, 255, 0.98);
        border: 1px solid rgba(24, 24, 27, 0.12);
        border-radius: 16px;
        box-shadow: 0 18px 42px rgba(24, 24, 27, 0.16);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        padding: 14px 15px 13px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        color: #18181b;
        display: none;
      }
      .cindy-ask-pop.open { display: block; }
      .cindy-ask-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
        font-size: 13px;
        font-weight: 700;
      }
      .cindy-ask-close {
        border: none;
        background: transparent;
        color: #71717a;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 5px;
      }
      .cindy-ask-ctx {
        font-size: 11.5px;
        color: #71717a;
        margin-bottom: 8px;
      }
      .cindy-ask-pop textarea {
        width: 100%;
        min-height: 82px;
        resize: vertical;
        border: 1px solid #d4d4d8;
        border-radius: 10px;
        padding: 8px 10px;
        font-family: inherit;
        font-size: 13px;
        line-height: 1.5;
        color: #18181b;
        background: #fafafa;
        outline: none;
      }
      .cindy-ask-pop textarea:focus {
        border-color: #18181b;
        background: #fff;
      }
      .cindy-ask-pass {
        width: 100%;
        margin-top: 7px;
        border: 1px solid #d4d4d8;
        border-radius: 9px;
        padding: 6px 9px;
        font-family: inherit;
        font-size: 12.5px;
        outline: none;
        display: none;
      }
      .cindy-ask-pass.show { display: block; }
      .cindy-ask-hp { position: absolute; left: -9999px; opacity: 0; pointer-events: none; }
      .cindy-ask-foot {
        margin-top: 9px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .cindy-ask-msg {
        font-size: 11.5px;
        color: #71717a;
        min-height: 16px;
        flex: 1;
      }
      .cindy-ask-msg.ok { color: #15803d; font-weight: 600; }
      .cindy-ask-msg.err { color: #b91c1c; font-weight: 600; }
      .cindy-ask-send {
        border: none;
        background: #18181b;
        color: #fff;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 600;
        padding: 7px 14px;
        border-radius: 999px;
        cursor: pointer;
        white-space: nowrap;
      }
      .cindy-ask-send:disabled { opacity: 0.5; cursor: not-allowed; }
      .cindy-ask-copy {
        border: 1px solid #d4d4d8;
        background: #fff;
        color: #3f3f46;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        padding: 5px 10px;
        border-radius: 999px;
        cursor: pointer;
        display: none;
      }
      .cindy-ask-copy.show { display: inline-flex; }
      .cindy-ask-imgs {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 7px;
      }
      .cindy-ask-thumb {
        position: relative;
        width: 56px;
        height: 56px;
        border-radius: 8px;
        overflow: hidden;
        border: 1px solid #e4e4e7;
      }
      .cindy-ask-thumb img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .cindy-ask-thumb button {
        position: absolute;
        top: 2px;
        right: 2px;
        width: 16px;
        height: 16px;
        border: none;
        border-radius: 50%;
        background: rgba(24, 24, 27, 0.72);
        color: #fff;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        padding: 0;
      }
      .cindy-ask-imgbtn {
        border: 1px solid #d4d4d8;
        background: #fff;
        color: #3f3f46;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        padding: 5px 9px;
        border-radius: 999px;
        cursor: pointer;
        white-space: nowrap;
      }
      .cindy-ask-imgbtn:hover { background: #f4f4f5; }
      @media print {
        .cindy-trk-pill, .cindy-ask-pop { display: none !important; }
      }
      @media (max-width: 520px) {
        .cindy-trk-pill {
          right: 10px;
          bottom: 10px;
          padding: 6px 11px;
          font-size: 12px;
        }
        .cindy-ask-pop {
          right: 10px;
          bottom: 50px;
        }
      }
    `;
    document.head.appendChild(style);

    const pill = document.createElement('div');
    pill.className = 'cindy-trk-pill';
    pill.title = '自动记录本次学习时长，90 秒无操作自动暂停';
    pill.innerHTML = `
      <a href="./index.html">← 题库</a>
      <span class="cindy-trk-sep"></span>
      <span class="cindy-trk-dot" aria-hidden="true"></span>
      <span class="cindy-trk-time" id="cindyTrkTime">00:00</span>
      <span class="cindy-trk-sep"></span>
      <button type="button" class="cindy-done-btn" id="cindyDoneBtn" title="标记为已懂">○ 已懂</button>
      <span class="cindy-trk-sep"></span>
      <button type="button" class="cindy-ask-btn" id="cindyAskToggle">? 提问</button>
    `;
    document.body.appendChild(pill);

    const doneBtn = pill.querySelector('#cindyDoneBtn');
    const syncDoneBtn = () => {
      const done = getMastery(meta.id) === 'done';
      doneBtn.textContent = done ? '✓ 已懂' : '○ 已懂';
      doneBtn.classList.toggle('is-done', done);
    };
    syncDoneBtn();
    doneBtn.addEventListener('click', () => {
      const next = getMastery(meta.id) === 'done' ? 'new' : 'done';
      setMastery(meta.id, next);
      syncDoneBtn();
      doneBtn.classList.add('pop');
      setTimeout(() => doneBtn.classList.remove('pop'), 180);
    });

    const pop = document.createElement('div');
    pop.className = 'cindy-ask-pop';
    pop.innerHTML = `
      <div class="cindy-ask-head">
        <span>记个疑问</span>
        <button type="button" class="cindy-ask-close" id="cindyAskClose" aria-label="关闭">×</button>
      </div>
      <div class="cindy-ask-ctx">关联：${meta.subjectLabel} · ${meta.title}</div>
      <textarea id="cindyAskText" maxlength="1000" placeholder="哪一步没看懂？可打字或 Ctrl+V 贴图…"></textarea>
      <div class="cindy-ask-imgs" id="cindyAskImgs"></div>
      <input type="file" id="cindyAskFile" accept="image/*" multiple hidden />
      <input type="password" class="cindy-ask-pass" id="cindyAskPass" placeholder="输入提问口令（仅需输一次）" />
      <input type="text" class="cindy-ask-hp" id="cindyAskHp" tabindex="-1" autocomplete="off" />
      <div class="cindy-ask-foot">
        <button type="button" class="cindy-ask-imgbtn" id="cindyAskImgBtn">📷 图片</button>
        <span class="cindy-ask-msg" id="cindyAskMsg"></span>
        <button type="button" class="cindy-ask-copy" id="cindyAskCopy">复制</button>
        <button type="button" class="cindy-ask-send" id="cindyAskSend">发送</button>
      </div>
    `;
    document.body.appendChild(pop);

    const toggleBtn = pill.querySelector('#cindyAskToggle');
    const closeBtn = pop.querySelector('#cindyAskClose');
    const textEl = pop.querySelector('#cindyAskText');
    const imgsEl = pop.querySelector('#cindyAskImgs');
    const fileEl = pop.querySelector('#cindyAskFile');
    const imgBtn = pop.querySelector('#cindyAskImgBtn');
    const passEl = pop.querySelector('#cindyAskPass');
    const hpEl = pop.querySelector('#cindyAskHp');
    const msgEl = pop.querySelector('#cindyAskMsg');
    const sendBtn = pop.querySelector('#cindyAskSend');
    const copyBtn = pop.querySelector('#cindyAskCopy');

    let popImages = [];
    const renderPopImgs = () => {
      imgsEl.innerHTML = '';
      popImages.forEach((im, idx) => {
        const box = document.createElement('div');
        box.className = 'cindy-ask-thumb';
        const img = document.createElement('img');
        img.src = im.dataUrl;
        img.alt = `附图${idx + 1}`;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.addEventListener('click', () => {
          popImages.splice(idx, 1);
          renderPopImgs();
        });
        box.appendChild(img);
        box.appendChild(del);
        imgsEl.appendChild(box);
      });
    };

    const addPopFiles = async (files) => {
      const arr = Array.from(files || []).filter(f => f.type && f.type.startsWith('image/'));
      for (const f of arr) {
        if (popImages.length >= 3) {
          msgEl.textContent = '最多附 3 张图';
          msgEl.className = 'cindy-ask-msg err';
          break;
        }
        try {
          msgEl.textContent = '正在压缩图片…';
          msgEl.className = 'cindy-ask-msg';
          const out = await compressImage(f);
          popImages.push(out);
          renderPopImgs();
          msgEl.textContent = '';
        } catch (err) {
          msgEl.textContent = err.message || '图片处理失败';
          msgEl.className = 'cindy-ask-msg err';
        }
      }
    };

    imgBtn.addEventListener('click', () => fileEl.click());
    fileEl.addEventListener('change', async () => {
      await addPopFiles(fileEl.files);
      fileEl.value = '';
    });
    textEl.addEventListener('paste', async e => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const files = [];
      for (const it of items) {
        if (it.type && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) await addPopFiles(files);
    });

    passEl.value = getSavedPasscode();

    const closePop = () => pop.classList.remove('open');
    toggleBtn.addEventListener('click', () => {
      const opening = !pop.classList.contains('open');
      pop.classList.toggle('open');
      if (opening) {
        msgEl.textContent = '';
        msgEl.className = 'cindy-ask-msg';
        copyBtn.classList.remove('show');
        textEl.focus();
      }
    });
    closeBtn.addEventListener('click', closePop);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && pop.classList.contains('open')) closePop();
    });

    copyBtn.addEventListener('click', async () => {
      const txt = `[${meta.subjectLabel}] ${meta.title}\n${textEl.value.trim()}`;
      try {
        await navigator.clipboard.writeText(txt);
        msgEl.textContent = '已复制，粘贴发微信即可';
        msgEl.className = 'cindy-ask-msg ok';
      } catch (_) {
        msgEl.textContent = '请手动长按复制文本框内容';
        msgEl.className = 'cindy-ask-msg';
      }
    });

    sendBtn.addEventListener('click', async () => {
      const content = textEl.value.trim();
      if (content.length < 2 && popImages.length === 0) {
        msgEl.textContent = '写几个字或附张图吧';
        msgEl.className = 'cindy-ask-msg err';
        return;
      }
      sendBtn.disabled = true;
      msgEl.textContent = popImages.length > 0 ? '正在上传图片并发送…' : '正在发送…';
      msgEl.className = 'cindy-ask-msg';
      copyBtn.classList.remove('show');
      const passcode = passEl.value.trim();
      try {
        const res = await fetch('/api/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: meta.subject,
            problemTitle: meta.title,
            pageUrl: window.location.href,
            content,
            images: popImages.map(im => im.dataUrl),
            passcode,
            website: hpEl.value,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (data.needPasscode) {
            passEl.classList.add('show');
            passEl.focus();
          }
          msgEl.textContent = data.error || '发送失败，可先复制发微信';
          msgEl.className = 'cindy-ask-msg err';
          copyBtn.classList.add('show');
          return;
        }
        if (passcode) savePasscode(passcode);
        textEl.value = '';
        popImages = [];
        renderPopImgs();
        msgEl.textContent = '已发送给老师！';
        msgEl.className = 'cindy-ask-msg ok';
        setTimeout(closePop, 1200);
      } catch (_) {
        msgEl.textContent = '当前环境未接后端，可复制发微信';
        msgEl.className = 'cindy-ask-msg err';
        copyBtn.classList.add('show');
      } finally {
        sendBtn.disabled = false;
      }
    });

    return {
      pill,
      timeEl: pill.querySelector('#cindyTrkTime'),
    };
  }

  function init() {
    recordVisit();
    const ui = mountBadge();

    const markActive = () => {
      lastActiveAt = Date.now();
      if (isPaused) {
        isPaused = false;
        ui.pill.classList.remove('paused');
        ui.timeEl.textContent = formatClock(sessionSec);
      }
    };

    ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click', 'input'].forEach(ev => {
      window.addEventListener(ev, markActive, { passive: true });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flush(false);
      } else {
        markActive();
      }
    });

    window.addEventListener('pagehide', () => flush(false));
    window.addEventListener('beforeunload', () => flush(false));

    setInterval(() => {
      const visible = document.visibilityState === 'visible';
      const idle = Date.now() - lastActiveAt > IDLE_LIMIT_MS;
      if (!visible || idle) {
        if (!isPaused) {
          isPaused = true;
          ui.pill.classList.add('paused');
          ui.timeEl.textContent = `${formatClock(sessionSec)} 暂停`;
        }
        return;
      }
      if (isPaused) {
        isPaused = false;
        ui.pill.classList.remove('paused');
      }
      // If crossed midnight, flush old day first
      if (getDateKey() !== activeDayKey) {
        flush(false);
        activeDayKey = getDateKey();
      }
      unsavedSec += 1;
      sessionSec += 1;
      ui.timeEl.textContent = formatClock(sessionSec);
      if (unsavedSec >= FLUSH_INTERVAL_MS / 1000) {
        flush(false);
      }
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
