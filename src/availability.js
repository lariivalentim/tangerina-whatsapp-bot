import { addDays, weekday, minutesOf } from './time.js';

export function createAvailability({ db, bar }) {
  const baseSlots = (date) => (bar.closedDates?.includes(date) ? [] : bar.slots[String(weekday(date))] ?? []);

  /** Horários livres em `date` para `people` pessoas, considerando a antecedência mínima. */
  function slots(date, people, now) {
    if (date < now.date) return [];
    const earliest = date === now.date ? minutesOf(now.time) + (bar.minAdvanceMinutes ?? 0) : -1;
    return baseSlots(date).filter((t) =>
      minutesOf(t) >= earliest && db.bookedPeople(date, t) + people <= bar.capacityPerSlot);
  }

  /** Próximas datas (dentro de daysAhead) com pelo menos um horário livre. */
  function dates(now) {
    const out = [];
    for (let i = 0; i < (bar.daysAhead ?? 14); i++) {
      const d = addDays(now.date, i);
      if (slots(d, 1, now).length) out.push(d);
    }
    return out;
  }

  const lastDate = (now) => addDays(now.date, (bar.daysAhead ?? 14) - 1);
  const isOpenDay = (date) => baseSlots(date).length > 0;

  return { slots, dates, lastDate, isOpenDay };
}
