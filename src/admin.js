import { addDays, formatDateLong } from './time.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STATUS = {
  confirmada: ['Confirmada', 'ok'],
  compareceu: ['Chegou', 'done'],
  nao_compareceu: ['Não veio', 'warn'],
  cancelada: ['Cancelada', 'off'],
};
const fmtPhone = (p) => (p ? `+${p}` : '—');
let tz = 'America/Sao_Paulo';
const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz });

function statusForm(r, status, label, csrf, cls = '') {
  return `<form method="post" action="/admin/status">
    <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="id" value="${r.id}">
    <input type="hidden" name="status" value="${status}">
    ${status === 'cancelada' && r.phone ? '<input type="hidden" name="notify" value="1">' : ''}
    <button class="${cls}" ${status === 'cancelada' ? `onclick="return confirm('Cancelar a reserva ${esc(r.code)}${r.phone ? ' e avisar o cliente pelo WhatsApp' : ''}?')"` : ''}>${label}</button>
  </form>`;
}

function reservationCard(r, csrf) {
  const [label, cls] = STATUS[r.status] ?? [r.status, ''];
  const actions = r.status === 'confirmada'
    ? statusForm(r, 'compareceu', 'Chegou', csrf, 'primary') + statusForm(r, 'nao_compareceu', 'Não veio', csrf) + statusForm(r, 'cancelada', 'Cancelar', csrf, 'danger')
    : statusForm(r, 'confirmada', 'Reativar', csrf);
  return `<article class="res ${r.status}">
    <div class="time">${esc(r.time)}</div>
    <div class="info">
      <div class="name">${esc(r.name)} <span class="pill ${cls}">${label}</span></div>
      <div class="meta">👥 ${r.people} · ${esc(r.code)} · ${r.source === 'manual' ? '✍️ manual' : '💬 WhatsApp'}
        ${r.phone ? ` · <a href="https://wa.me/${esc(r.phone)}" target="_blank" rel="noopener">${fmtPhone(esc(r.phone))}</a>` : ''}</div>
      ${r.notes ? `<div class="notes">💬 ${esc(r.notes)}</div>` : ''}
      <div class="actions">${actions}</div>
    </div>
  </article>`;
}

function handoffCard(h, csrf) {
  const msgs = h.messages.map((m) => `<div class="msg ${m.direction}"><span>${esc(m.body).replace(/\n/g, '<br>')}</span><time>${hhmm(m.at)}</time></div>`).join('');
  const windowOpen = h.last_inbound_at && Date.now() - h.last_inbound_at < 24 * 3600e3;
  return `<article class="chat">
    <header><strong>${esc(h.name || 'Cliente')}</strong> <a href="https://wa.me/${esc(h.phone)}" target="_blank" rel="noopener">${fmtPhone(esc(h.phone))}</a></header>
    <div class="msgs">${msgs || '<p class="muted">Sem mensagens.</p>'}</div>
    ${windowOpen ? '' : '<p class="muted">⚠️ Cliente não escreve há mais de 24h — a Meta pode bloquear texto livre.</p>'}
    <form method="post" action="/admin/reply" class="reply">
      <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="phone" value="${esc(h.phone)}">
      <textarea name="text" rows="2" placeholder="Responder ao cliente…" required></textarea>
      <button class="primary">Enviar</button>
    </form>
    <form method="post" action="/admin/release">
      <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="phone" value="${esc(h.phone)}">
      <input type="hidden" name="notify" value="1">
      <button>Encerrar e devolver ao robô</button>
    </form>
  </article>`;
}

export function renderAdmin({ bar, date, today, reservations, handoffs, csrf, flash, dryRun }) {
  tz = bar.timezone;
  const active = reservations.filter((r) => r.status !== 'cancelada');
  const people = active.reduce((n, r) => n + r.people, 0);
  const arrived = reservations.filter((r) => r.status === 'compareceu').reduce((n, r) => n + r.people, 0);

  return `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agenda · ${esc(bar.name)}</title>
<style>
  :root { --bg:#fff8f1; --card:#fff; --ink:#2b1d12; --muted:#8a7565; --line:#f0dfcf; --brand:#f07c1a; --brand-ink:#fff;
          --ok:#e8f6ec; --ok-ink:#1d7a3a; --warn:#fff1d6; --warn-ink:#8a5a00; --off:#f1eeec; --off-ink:#7b706a; --done:#e6effc; --done-ink:#1f4f9a; --danger:#b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg:#1a130e; --card:#241b14; --ink:#f6ebe1; --muted:#b39c8a; --line:#3a2c21;
          --ok:#173322; --ok-ink:#7fd69b; --warn:#3a2c0e; --warn-ink:#f1c46b; --off:#2c2622; --off-ink:#a89a90; --done:#172740; --done-ink:#8fb5ef; --danger:#ff8a80; } }
  * { box-sizing:border-box } body { margin:0; font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif; background:var(--bg); color:var(--ink) }
  .wrap { max-width:960px; margin:0 auto; padding:16px }
  h1 { font-size:20px; margin:0 } h2 { font-size:16px; margin:28px 0 10px }
  .top { display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between }
  .nav { display:flex; gap:6px; align-items:center; flex-wrap:wrap }
  a { color:var(--brand) } .muted { color:var(--muted); font-size:13px }
  button, .btn { font:inherit; font-size:13px; border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:8px; padding:6px 10px; cursor:pointer; text-decoration:none; display:inline-block }
  button.primary, .btn.primary { background:var(--brand); border-color:var(--brand); color:var(--brand-ink) }
  button.danger { color:var(--danger) }
  input, textarea { font:inherit; border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:8px; padding:7px 9px; width:100% }
  .stats { display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin:16px 0 }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px }
  .stat b { display:block; font-size:22px } .stat span { color:var(--muted); font-size:13px }
  .res { display:flex; gap:14px; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px; margin-bottom:8px }
  .res.cancelada { opacity:.6 } .res .time { font-weight:700; font-size:18px; min-width:56px; font-variant-numeric:tabular-nums }
  .info { flex:1; min-width:0 } .name { font-weight:600 } .meta, .notes { font-size:13px; color:var(--muted); overflow-wrap:anywhere }
  .notes { color:var(--ink); margin-top:4px }
  .actions { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px } .actions form { margin:0 }
  .pill { font-size:11px; font-weight:600; padding:2px 8px; border-radius:99px; margin-left:4px; vertical-align:1px }
  .pill.ok { background:var(--ok); color:var(--ok-ink) } .pill.warn { background:var(--warn); color:var(--warn-ink) }
  .pill.off { background:var(--off); color:var(--off-ink) } .pill.done { background:var(--done); color:var(--done-ink) }
  .flash { background:var(--ok); color:var(--ok-ink); padding:10px 12px; border-radius:10px; margin-top:12px }
  .banner { background:var(--warn); color:var(--warn-ink); padding:10px 12px; border-radius:10px; margin-top:12px; font-size:13px }
  .chats { display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:10px }
  .chat { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px; display:flex; flex-direction:column; gap:8px }
  .msgs { max-height:280px; overflow:auto; display:flex; flex-direction:column; gap:4px }
  .msg { font-size:13px; padding:6px 9px; border-radius:10px; max-width:88%; background:var(--off) } .msg time { display:block; font-size:10px; color:var(--muted) }
  .msg.in { align-self:flex-start } .msg.bot, .msg.staff { align-self:flex-end; background:var(--done) } .msg.staff { background:var(--ok) }
  .reply { display:flex; gap:6px; align-items:flex-end }
  details.new { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px; margin-top:12px }
  details.new summary { cursor:pointer; font-weight:600 }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:8px; margin-top:10px }
  label { font-size:12px; color:var(--muted) }
  .empty { text-align:center; color:var(--muted); padding:28px; border:1px dashed var(--line); border-radius:12px }
</style></head>
<body><div class="wrap">
  <div class="top">
    <h1>🍊 Agenda · ${esc(bar.name)}</h1>
    <form class="nav" method="get" action="/admin">
      <a class="btn" href="/admin?date=${addDays(date, -1)}">‹</a>
      <input type="date" name="date" value="${date}" onchange="this.form.submit()" style="width:auto">
      <a class="btn" href="/admin?date=${addDays(date, 1)}">›</a>
      ${date !== today ? '<a class="btn" href="/admin">Hoje</a>' : ''}
      <a class="btn" href="/admin?date=${date}">Atualizar</a>
    </form>
  </div>
  ${dryRun ? '<div class="banner">Modo de teste: WhatsApp não configurado, nenhuma mensagem é enviada de verdade.</div>' : ''}
  ${flash ? `<div class="flash">${esc(flash)}</div>` : ''}

  ${handoffs.length ? `<h2>🙋 Clientes aguardando atendente (${handoffs.length})</h2><div class="chats">${handoffs.map((h) => handoffCard(h, csrf)).join('')}</div>` : ''}

  <h2>${esc(formatDateLong(date))}${date === today ? ' · hoje' : ''}</h2>
  <div class="stats">
    <div class="stat"><b>${active.length}</b><span>reservas</span></div>
    <div class="stat"><b>${people}</b><span>pessoas esperadas</span></div>
    <div class="stat"><b>${arrived}</b><span>já chegaram</span></div>
  </div>
  ${reservations.length ? reservations.map((r) => reservationCard(r, csrf)).join('') : '<div class="empty">Nenhuma reserva para este dia.</div>'}

  <details class="new">
    <summary>+ Nova reserva manual (telefone, balcão…)</summary>
    <form method="post" action="/admin/reserve">
      <input type="hidden" name="csrf" value="${csrf}">
      <div class="grid">
        <div><label>Nome</label><input name="name" required></div>
        <div><label>WhatsApp (opcional)</label><input name="phone" inputmode="tel" placeholder="5511999999999"></div>
        <div><label>Pessoas</label><input name="people" type="number" min="1" value="2" required></div>
        <div><label>Data</label><input name="date" type="date" value="${date}" required></div>
        <div><label>Horário</label><input name="time" type="time" value="20:00" required></div>
        <div><label>Observações</label><input name="notes"></div>
      </div>
      <p><button class="primary">Salvar reserva</button></p>
    </form>
  </details>
  <p class="muted">Capacidade configurada: ${bar.capacityPerSlot} pessoas por horário. Reservas manuais não checam lotação.</p>
</div></body></html>`;
}
