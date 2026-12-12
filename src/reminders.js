import { nowLocal, formatDateLong } from './time.js';

/**
 * Envia lembrete X horas antes da reserva. Fora da janela de 24h a Meta só aceita
 * "modelos de mensagem" aprovados, por isso o lembrete usa REMINDER_TEMPLATE.
 * Parâmetros do modelo: {{1}} nome, {{2}} data, {{3}} horário, {{4}} nº de pessoas.
 */
export function startReminders({ db, bar, wa, template, lang, intervalMs = 5 * 60e3, log = console }) {
  if (!template) { log.info?.('Lembretes desligados (REMINDER_TEMPLATE vazio).'); return () => {}; }

  async function tick() {
    const from = nowLocal(bar.timezone);
    const to = nowLocal(bar.timezone, Date.now() + (bar.reminderHoursBefore ?? 3) * 3600e3);
    for (const r of db.dueReminders(`${from.date} ${from.time}`, `${to.date} ${to.time}`)) {
      try {
        await wa.send(r.phone, { type: 'template', name: template, lang, params: [r.name.split(' ')[0], formatDateLong(r.date), r.time, r.people] });
        db.logMessage(r.phone, 'bot', `[lembrete] ${r.code} ${r.date} ${r.time}`);
      } catch (e) {
        log.error('Falha no lembrete', r.code, e.message);
      }
      db.markReminderSent(r.id); // marca mesmo com erro para não insistir indefinidamente
    }
  }

  tick().catch((e) => log.error(e));
  const t = setInterval(() => tick().catch((e) => log.error(e)), intervalMs);
  return () => clearInterval(t);
}
