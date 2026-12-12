import { createServer } from 'node:http';
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { config, bar } from './config.js';
import { openDb } from './db.js';
import { createBot } from './bot.js';
import { createWhatsApp, toPlainText } from './whatsapp.js';
import { startReminders } from './reminders.js';
import { renderAdmin } from './admin.js';
import { nowLocal } from './time.js';

const db = openDb(config.dbPath);
const wa = createWhatsApp({ ...config.whatsapp, dryRun: config.dryRun });

async function sendAndLog(phone, reply, direction = 'bot') {
  await wa.send(phone, reply);
  db.logMessage(phone, direction, toPlainText(reply));
}

async function notifyStaff(message) {
  for (const p of config.staffPhones) {
    // Obs.: a Meta só entrega texto livre se o número da equipe mandou mensagem ao bot nas últimas 24h.
    await wa.send(p, { type: 'text', text: message }).catch((e) => console.warn(`Aviso à equipe (${p}) falhou: ${e.message}`));
  }
}

const bot = createBot({ db, bar, notifyStaff });

// Processa as mensagens de cada cliente em ordem (uma de cada vez).
const queues = new Map();
function enqueue(phone, job) {
  const prev = queues.get(phone) ?? Promise.resolve();
  const next = prev.then(job).catch((e) => console.error(`Erro ao atender ${phone}:`, e.message, e.details ?? ''));
  queues.set(phone, next);
  next.finally(() => { if (queues.get(phone) === next) queues.delete(phone); });
}

async function onIncoming(m, contactName) {
  if (!m?.id || !db.markProcessed(m.id)) return;
  const phone = m.from;
  db.touchContact(phone, contactName);

  let text = null; let replyId = null; let unsupported = false;
  if (m.type === 'text') text = m.text?.body ?? '';
  else if (m.type === 'interactive') {
    const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
    replyId = r?.id ?? null; text = r?.title ?? '';
  } else if (m.type === 'button') text = m.button?.text ?? ''; // botão de resposta rápida de um modelo
  else unsupported = true;

  db.logMessage(phone, 'in', text || `[${m.type}]`);
  wa.markRead(m.id);
  const replies = await bot.handle({ phone, name: contactName, text, replyId, unsupported });
  for (const r of replies) await sendAndLog(phone, r);
}

function validSignature(raw, header) {
  if (!config.whatsapp.appSecret) return true; // recomendado configurar em produção
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', config.whatsapp.appSecret).update(raw).digest('hex')}`);
  const got = Buffer.from(header);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('payload grande demais')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ── Painel /admin ───────────────────────────────────────────
const csrf = randomBytes(16).toString('hex');

function checkAuth(req) {
  const [type, b64] = (req.headers.authorization ?? '').split(' ');
  if (type !== 'Basic' || !b64) return false;
  const [user, ...rest] = Buffer.from(b64, 'base64').toString().split(':');
  const pass = rest.join(':');
  const eq = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  return eq(user, config.admin.user) & eq(pass, config.admin.password);
}

const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers }); res.end(body); };
const redirect = (res, to) => send(res, 303, '', { Location: to });

const VALID_STATUS = new Set(['confirmada', 'cancelada', 'compareceu', 'nao_compareceu']);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');
const isTime = (s) => /^\d{2}:\d{2}$/.test(s ?? '');

async function handleAdmin(req, res, url) {
  if (!config.admin.password) return send(res, 503, 'Defina ADMIN_PASSWORD no .env para usar o painel.');
  if (!checkAuth(req)) return send(res, 401, 'Login necessário', { 'WWW-Authenticate': 'Basic realm="Tangerina", charset="UTF-8"' });

  const today = nowLocal(bar.timezone).date;
  if (req.method === 'GET' && url.pathname === '/admin') {
    const date = isDate(url.searchParams.get('date')) ? url.searchParams.get('date') : today;
    const handoffs = db.handoffs().map((h) => ({ ...h, messages: db.recentMessages(h.phone, 15) }));
    const html = renderAdmin({ bar, date, today, reservations: db.reservationsOn(date), handoffs, csrf,
      flash: url.searchParams.get('msg'), dryRun: config.dryRun });
    return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  }

  if (req.method !== 'POST') return send(res, 405, 'Método não permitido');
  const form = new URLSearchParams((await readBody(req, 64e3)).toString());
  if (form.get('csrf') !== csrf) return send(res, 403, 'Sessão expirada. Volte e recarregue a página.');
  const back = (msg, date = form.get('date')) => redirect(res, `/admin?date=${isDate(date) ? date : today}${msg ? `&msg=${encodeURIComponent(msg)}` : ''}`);
  const phone = (form.get('phone') ?? '').replace(/\D/g, '');

  try {
    switch (url.pathname) {
      case '/admin/status': {
        const r = db.getReservation(Number(form.get('id')));
        const status = form.get('status');
        if (!r || !VALID_STATUS.has(status)) return back('Reserva não encontrada.');
        db.setStatus(r.id, status);
        if (status === 'cancelada' && form.get('notify') === '1' && r.phone) {
          await sendAndLog(r.phone, { type: 'text', text: `Olá, ${r.name.split(' ')[0]}! Sua reserva *${r.code}* para ${r.date.split('-').reverse().slice(0, 2).join('/')} às ${r.time} foi cancelada pela nossa equipe. Qualquer dúvida, responda aqui. 🍊` }, 'staff')
            .catch((e) => console.warn(e.message));
        }
        return back(`Reserva ${r.code} atualizada.`, r.date);
      }
      case '/admin/reserve': {
        const people = Number(form.get('people'));
        const date = form.get('date'); const time = form.get('time'); const name = (form.get('name') ?? '').trim().slice(0, 60);
        if (!name || !isDate(date) || !isTime(time) || !(people >= 1)) return back('Preencha nome, data, horário e pessoas.');
        const r = db.createReservation({ phone: phone || null, name, people, date, time, notes: (form.get('notes') ?? '').slice(0, 200), source: 'manual' });
        return back(`Reserva ${r.code} criada.`, date);
      }
      case '/admin/reply': {
        const body = (form.get('text') ?? '').trim();
        if (!phone || !body) return back('Mensagem vazia.');
        await sendAndLog(phone, { type: 'text', text: body }, 'staff');
        db.saveSession(phone, 'handoff', {}, Date.now() + (bar.handoffHours ?? 2) * 3600e3);
        return back('Mensagem enviada.');
      }
      case '/admin/release': {
        if (!phone) return back();
        db.saveSession(phone, 'idle');
        if (form.get('notify') === '1') await sendAndLog(phone, { type: 'text', text: 'Atendimento encerrado. Obrigado! 🧡 Se precisar, digite *menu* para falar com o assistente.' }, 'staff').catch(() => {});
        return back('Conversa devolvida ao robô.');
      }
      default: return send(res, 404, 'Não encontrado');
    }
  } catch (e) {
    console.error(e);
    return back(`Erro: ${e.message}`);
  }
}

// ── Rotas ──────────────────────────────────────────────────
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/webhook' && req.method === 'GET') {
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && config.whatsapp.verifyToken
        && url.searchParams.get('hub.verify_token') === config.whatsapp.verifyToken;
      return ok ? send(res, 200, url.searchParams.get('hub.challenge') ?? '') : send(res, 403, 'Token de verificação inválido');
    }

    if (url.pathname === '/webhook' && req.method === 'POST') {
      const raw = await readBody(req);
      if (!validSignature(raw, req.headers['x-hub-signature-256'])) return send(res, 401, 'Assinatura inválida');
      send(res, 200, 'ok'); // responde rápido; a Meta reenvia se demorar
      const payload = JSON.parse(raw.toString() || '{}');
      for (const entry of payload.entry ?? []) {
        for (const change of entry.changes ?? []) {
          const v = change.value ?? {};
          const names = Object.fromEntries((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
          for (const m of v.messages ?? []) enqueue(m.from, () => onIncoming(m, names[m.from]));
          for (const st of v.statuses ?? []) {
            if (st.status === 'failed') console.warn('Mensagem não entregue para', st.recipient_id, st.errors?.[0]?.title ?? '');
          }
        }
      }
      return;
    }

    if (url.pathname === '/health') return send(res, 200, 'ok');
    if (url.pathname === '/') return redirect(res, '/admin');
    if (url.pathname.startsWith('/admin')) return await handleAdmin(req, res, url);
    return send(res, 404, 'Não encontrado');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, 'Erro interno');
  }
});

server.listen(config.port, () => {
  console.log(`🍊 ${bar.name} — robô de reservas rodando na porta ${config.port}`);
  if (config.dryRun) console.log('⚠️  Modo de teste: sem WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID, nada é enviado de verdade.');
  if (!config.whatsapp.appSecret) console.log('⚠️  WHATSAPP_APP_SECRET vazio: assinatura do webhook não está sendo verificada.');
});

startReminders({ db, bar, wa, template: config.reminder.template, lang: config.reminder.lang });
