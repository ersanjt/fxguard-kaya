// Keep calendar dates independent of timezone. Accept the legacy M/D/YYYY input too.
function normalizeBirthDate(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') return false;
    let date = value.trim();
    const legacy = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (legacy) date = [legacy[3], legacy[1].padStart(2, '0'), legacy[2].padStart(2, '0')].join('-');
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return false;
    const timestamp = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return false;
    const today = new Date();
    const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return timestamp <= localDay ? date : false;
}

module.exports = { normalizeBirthDate };
