// Each profile has separate records for every paper, the calendar and the supplement.
const progress = (() => {
  try {
    if (window.top !== window && window.top.studyProgress) {
      document.addEventListener('click', event => {
        if (!event.target.closest('a[href="index.html#home"]')) return;
        event.preventDefault();
        window.top.location.hash = 'home';
      });
      return window.top.studyProgress;
    }
  } catch {}
  const prefix = 'grade7-advanced-v1:';
  let profile = 'guest';
  let records = {};
  let onSave = () => {};
  function normalizeDailyRecords(saved) {
    const normalized = {...saved};
    for (const id of Object.keys(normalized)) {
      const item = normalized[id];
      if (!/^daily-zhuyin-\d{4}-\d{2}-\d{2}$/.test(id) || item?.value?.revision !== 2) continue;
      const revisedId = 'daily-zhuyin-v2-' + id.slice(-10);
      if (!normalized[revisedId] || item.changed > normalized[revisedId].changed) normalized[revisedId] = item;
      delete normalized[id];
    }
    return normalized;
  }
  function load(id) {
    try { return normalizeDailyRecords(JSON.parse(localStorage.getItem(prefix + id) || '{}')); }
    catch { return {}; }
  }
  function select(id) {
    profile = id;
    records = load(id);
  }
  select('guest');
  function persist() {
    try { localStorage.setItem(prefix + profile, JSON.stringify(records)); }
    catch { onSave('localError'); return false; }
    return true;
  }
  return {
    select,
    read(id) { return structuredClone(records[id]?.value); },
    snapshot() { return structuredClone(records); },
    guestPapers() {
      if (profile === 'guest') return [];
      const papers = [];
      for (const [id, item] of Object.entries(load('guest'))) {
        if (!/^daily-zhuyin-(?:v2-)?\d{4}-\d{2}-\d{2}$/.test(id)) continue;
        const day = item?.value;
        const saved = records[id]?.value;
        if (!day?.answers || !Number.isInteger(day.current) || saved?.submitted) continue;
        const answered = Object.values(day.answers).filter(Number.isInteger).length;
        if (!answered && !day.submitted) continue;
        if (saved && !day.submitted && answered <= Object.keys(saved.answers || {}).length) continue;
        papers.push({id, date:id.slice(-10), answered, day, replacing:Boolean(saved)});
      }
      return papers.sort((a,b)=>b.date.localeCompare(a.date));
    },
    write(id, value) {
      const next = structuredClone(value);
      const previous = records[id]?.value;
      if (JSON.stringify(next) === JSON.stringify(previous)) return;
      const submitted = id.startsWith('daily-zhuyin-') &&
        ((next.submitted && !previous?.submitted) || (next.retry?.submitted && !previous?.retry?.submitted));
      const changed = Math.max(Date.now(), (records[id]?.changed || 0) + 1);
      records[id] = { changed, value: next };
      const stored = persist();
      onSave(id, submitted);
      return stored;
    },
    merge(other) {
      for (const [id, item] of Object.entries(normalizeDailyRecords(other))) {
        if (item && Number.isSafeInteger(item.changed) && item.value &&
            item.changed > (records[id]?.changed || 0)) {
          records[id] = structuredClone(item);
        }
      }
      persist();
    },
    onSave(fn) { onSave = fn; }
  };
})();
window.studyProgress = progress;
