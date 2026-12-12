import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { parseUserDate, parseUserTime } from '../src/time.js';
import { toPayload } from '../src/whatsapp.js';

const bar = {
  name: 'Tangerina Gastro Bar', address: 'Rua X', openingHoursText: 'Ter–Dom', timezone: 'America/Sao_Paulo',
  slots: { 0: [], 1: [], 2: ['19:00'], 3: ['19:00'], 4: ['19:00'], 5: ['18:00', '19:00', '20:00'], 6: ['18:00', '20:00'] },
  closedDates: ['2026-12-08'], capacityPerSlot: 10, maxPartySize: 8, daysAhead: 14,
  minAdvanceMinutes: 60, toleranceMinutes: 15, handoffHours: 2,
};
const FRIDAY_3PM = Date.parse('2026-12-04T15:00:00-03:00');

function setup() {
  const db = openDb(':memory:');
  const staff = [];
  let t = FRIDAY_3PM;
  const bot = createBot({ db, bar, now: () => t, notifyStaff: async (m) => staff.push(m) });
  const say = (text, phone = '5511988887777', name = 'Ana Souza') => bot.handle({ phone, name, text });
  const tap = (replyId, phone = '5511988887777', name = 'Ana Souza') => bot.handle({ phone, name, replyId });
  return { db, staff, say, tap, advance: (ms) => { t += ms; } };
}
const last = (r) => r.at(-1);

test('interpreta datas e horários em português', () => {
  const today = '2026-12-04'; // sexta
  assert.equal(parseUserDate('hoje', today), '2026-12-04');
  assert.equal(parseUserDate('amanhã', today), '2026-12-05');
  assert.equal(parseUserDate('dia 10/12', today), '2026-12-10');
  assert.equal(parseUserDate('02/01', today), '2027-01-02');
  assert.equal(parseUserDate('sábado', today), '2026-12-05');
  assert.equal(parseUserDate('31/02', today), null);
  assert.equal(parseUserTime('20h'), '20:00');
  assert.equal(parseUserTime('às 19:30'), '19:30');
  assert.equal(parseUserTime('20h30'), '20:30');
});

test('reserva completa pelo fluxo de botões e números', async () => {
  const { say, tap, db, staff } = setup();
  let r = await say('Oi');
  assert.equal(last(r).type, 'list');
  assert.match(last(r).text, /Olá, Ana/);

  r = await say('1'); // Fazer uma reserva
  assert.equal(last(r).rows[0].id, 'date:2026-12-04');
  assert.ok(!last(r).rows.some((x) => x.id === 'date:2026-12-08'), 'data fechada não aparece');

  r = await tap('date:2026-12-04');
  assert.match(last(r).text, /quantas pessoas/);

  r = await say('4 pessoas');
  assert.deepEqual(last(r).rows.map((x) => x.title), ['18:00', '19:00', '20:00']);

  r = await say('8h'); // entende como 20:00
  assert.match(last(r).text, /nome de \*Ana Souza\*/);
  r = await say('1'); // Sim
  r = await say('Aniversário da Ana');
  assert.match(last(r).text, /Aniversário/);
  r = await tap('confirm_yes');
  assert.match(last(r).text, /Reserva confirmada!.*TG-/s);

  const [res] = db.reservationsOn('2026-12-04');
  assert.equal(res.people, 4);
  assert.equal(res.time, '20:00');
  assert.equal(res.notes, 'Aniversário da Ana');
  assert.match(staff[0], /Nova reserva/);
});

test('respeita capacidade e antecedência mínima', async () => {
  const { say, db, advance } = setup();
  db.createReservation({ phone: '1', name: 'X', people: 8, date: '2026-12-04', time: '18:00' });
  await say('reserva');
  await say('hoje');
  let r = await say('3');
  assert.deepEqual(last(r).rows.map((x) => x.title), ['19:00', '20:00'], '18:00 lotado para 3');

  advance(3.5 * 3600e3); // 18:30 → só 20:00 respeita 60 min de antecedência
  r = await say('menu');
  await say('1'); await say('hoje');
  r = await say('2');
  assert.deepEqual(last(r).rows.map((x) => x.title), ['20:00']);
});

test('grupo grande é encaminhado para atendente', async () => {
  const { say, staff } = setup();
  await say('quero reservar uma mesa');
  await say('amanhã');
  let r = await say('15');
  assert.match(last(r).text, /mais de 8 pessoas/);
  r = await say('1');
  assert.match(last(r).text, /chamei alguém/);
  assert.match(staff.at(-1), /pediu atendente/);
  r = await say('olá, alguém aí?');
  assert.equal(r.length, 0, 'robô fica em silêncio durante atendimento');
  r = await say('menu');
  assert.equal(last(r).type, 'list', '"menu" devolve ao robô');
});

test('atendimento expira e o robô volta a responder', async () => {
  const { say, advance } = setup();
  await say('atendente');
  advance(3 * 3600e3);
  const r = await say('boa noite');
  assert.equal(last(r).type, 'list');
});

test('lista e cancela reservas do próprio cliente', async () => {
  const { say, tap, db } = setup();
  const phone = '5511988887777';
  const a = db.createReservation({ phone, name: 'Ana', people: 2, date: '2026-12-05', time: '20:00' });
  db.createReservation({ phone, name: 'Ana', people: 3, date: '2026-12-11', time: '19:00' });
  db.createReservation({ phone: '5511000000000', name: 'Outro', people: 2, date: '2026-12-05', time: '20:00' });

  let r = await say('minhas reservas');
  assert.match(last(r).text, /sáb, 05\/12.*sex, 11\/12/s);

  r = await say('quero cancelar');
  assert.equal(last(r).rows.length, 2);
  r = await tap(`cancel:${a.id}`);
  assert.match(last(r).text, /Cancelar a reserva de \*sábado/);
  r = await say('sim');
  assert.match(last(r).text, /cancelada/);
  assert.equal(db.getReservation(a.id).status, 'cancelada');
});

test('não permite cancelar reserva de outra pessoa', async () => {
  const { tap, say, db } = setup();
  const other = db.createReservation({ phone: '5511000000000', name: 'Outro', people: 2, date: '2026-12-05', time: '20:00' });
  db.createReservation({ phone: '5511988887777', name: 'Ana', people: 2, date: '2026-12-05', time: '18:00' });
  db.createReservation({ phone: '5511988887777', name: 'Ana', people: 2, date: '2026-12-06', time: '18:00' });
  await say('cancelar');
  const r = await tap(`cancel:${other.id}`);
  assert.match(last(r).text, /Escolha uma das reservas/);
  assert.equal(db.getReservation(other.id).status, 'confirmada');
});

test('valida datas inválidas, passadas e fechadas', async () => {
  const { say } = setup();
  await say('reservar');
  assert.match(last(await say('ontem à noite')).text, /Não consegui entender/);
  assert.match(last(await say('08/12')).text, /Não abrimos/);
  assert.match(last(await say('25/12')).text, /até 14 dias/);
  assert.match(last(await say('domingo')).text, /Não abrimos/);
});

test('formata payloads da API do WhatsApp dentro dos limites', () => {
  const p = toPayload('55119', { type: 'buttons', text: 'x', buttons: [{ id: 'a', title: 'Um título muito longo demais' }] });
  assert.equal(p.interactive.action.buttons[0].reply.title.length, 20);
  const l = toPayload('55119', { type: 'list', text: 'x', button: 'Ver', rows: Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, title: `${i}` })) });
  assert.equal(l.interactive.action.sections[0].rows.length, 10);
});
