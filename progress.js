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
  function select(id) {
    profile = id;
    try { records = JSON.parse(localStorage.getItem(prefix + id) || '{}'); }
    catch { records = {}; }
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
    write(id, value) {
      const next = structuredClone(value);
      if (JSON.stringify(next) === JSON.stringify(records[id]?.value)) return;
      const changed = Math.max(Date.now(), (records[id]?.changed || 0) + 1);
      records[id] = { changed, value: next };
      persist();
      onSave(id);
    },
    merge(other) {
      for (const [id, item] of Object.entries(other || {})) {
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
