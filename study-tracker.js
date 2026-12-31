(() => {
  'use strict';

  const STORAGE_KEY = 'cindy_study_log_v1';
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
        return obj;
      }
    } catch (_) {}
    return { days: {} };
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? safeParse(raw) : { days: {} };
    } catch (_) {
      return { days: {} };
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
    if (!incoming || !incoming.days) return current;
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

  function clearAll() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    return { days: {} };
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

  // Expose public API
  window.CindyTracker = {
    STORAGE_KEY,
    load,
    save,
    getDateKey,
    formatDuration,
    formatClock,
    addManualEntry,
    setDayNote,
    deleteDayItem,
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
      @media print {
        .cindy-trk-pill { display: none !important; }
      }
      @media (max-width: 520px) {
        .cindy-trk-pill {
          right: 10px;
          bottom: 10px;
          padding: 6px 11px;
          font-size: 12px;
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
    `;
    document.body.appendChild(pill);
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
