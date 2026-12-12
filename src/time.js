// Datas são strings locais do bar: 'YYYY-MM-DD' e horários 'HH:MM'.
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WEEKDAYS_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export function nowLocal(timezone, ms = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const toUTC = (date) => new Date(`${date}T12:00:00Z`);
export const weekday = (date) => toUTC(date).getUTCDay();
export const minutesOf = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };

export function addDays(date, n) {
  const d = toUTC(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function formatDate(date) { // "sex, 04/12"
  const [, m, d] = date.split('-');
  return `${WEEKDAYS[weekday(date)]}, ${d}/${m}`;
}

export function formatDateLong(date) { // "sexta-feira, 04/12"
  const [, m, d] = date.split('-');
  return `${WEEKDAYS_LONG[weekday(date)]}, ${d}/${m}`;
}

export const normalize = (s = '') => s.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

const WEEKDAY_WORDS = [['domingo'], ['segunda'], ['terca'], ['quarta'], ['quinta'], ['sexta'], ['sabado']];

export function parseUserDate(text, today) {
  const t = normalize(text);
  if (!t) return null;
  if (/\bhoje\b/.test(t)) return today;
  if (/\bdepois de amanha\b/.test(t)) return addDays(today, 2);
  if (/\bamanha\b/.test(t)) return addDays(today, 1);

  const m = t.match(/\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{2,4}))?\b/);
  if (m) {
    const day = Number(m[1]); const month = Number(m[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(today.slice(0, 4));
    let date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!m[3] && date < today) date = `${year + 1}${date.slice(4)}`;
    if (toUTC(date).toISOString().slice(0, 10) !== date) return null; // ex.: 31/02
    return date;
  }

  const wd = WEEKDAY_WORDS.findIndex(([w]) => t.includes(w));
  if (wd >= 0) {
    const diff = (wd - weekday(today) + 7) % 7;
    return addDays(today, diff);
  }
  return null;
}

export function parseUserTime(text) {
  const m = normalize(text).match(/\b(\d{1,2})\s*(?:[:h]\s*(\d{2})?)?\s*(?:h|hs|horas?)?\b/);
  if (!m) return null;
  const h = Number(m[1]); const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
