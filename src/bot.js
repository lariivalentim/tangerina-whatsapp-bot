import { nowLocal, addDays, formatDate, formatDateLong, normalize, parseUserDate, parseUserTime, minutesOf } from './time.js';
import { createAvailability } from './availability.js';

// Respostas que o robô devolve; o módulo whatsapp.js transforma em mensagens da API.
//   { type: 'text', text }
//   { type: 'buttons', text, buttons: [{ id, title }] }           (até 3 botões)
//   { type: 'list', text, button, rows: [{ id, title, description }] } (até 10 linhas)
const text = (t) => ({ type: 'text', text: t });
const buttons = (t, btns) => ({ type: 'buttons', text: t, buttons: btns });
const list = (t, button, rows) => ({ type: 'list', text: t, button, rows });

const RESET_WORDS = new Set(['menu', 'inicio', 'voltar', 'sair', 'oi', 'ola', 'oie', 'bom dia', 'boa tarde', 'boa noite', '0']);
const NO_WORDS = new Set(['nao', 'n', 'nenhuma', 'nenhum', 'sem', 'nada', 'sem observacoes', 'sem observacao']);

const MENU_ROWS = [
  { id: 'menu_reservar', title: 'Fazer uma reserva', description: 'Escolha dia, horário e nº de pessoas' },
  { id: 'menu_minhas', title: 'Minhas reservas', description: 'Veja suas reservas marcadas' },
  { id: 'menu_cancelar', title: 'Cancelar reserva', description: 'Desmarcar uma reserva' },
  { id: 'menu_info', title: 'Horários e endereço', description: 'Funcionamento, localização e cardápio' },
  { id: 'menu_atendente', title: 'Falar com atendente', description: 'Chamar alguém da equipe' },
];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function createBot({ db, bar, now = () => Date.now(), notifyStaff = async () => {} }) {
  const avail = createAvailability({ db, bar });
  const clock = () => nowLocal(bar.timezone, now());

  // ── utilidades de sessão ──────────────────────────────────
  // `options` guarda os ids mostrados para que o cliente possa responder digitando o número (1, 2, 3...).
  const save = (phone, state, data = {}) => db.saveSession(phone, state, data);
  const withOptions = (reply) => {
    const ids = reply.type === 'buttons' ? reply.buttons.map((b) => b.id) : reply.type === 'list' ? reply.rows.map((r) => r.id) : [];
    return ids;
  };
  function ask(phone, state, data, reply, ...extra) {
    save(phone, state, { ...data, options: withOptions(reply) });
    return [...extra, reply];
  }

  function resolveInput(msg, session) {
    const raw = (msg.text ?? '').trim();
    let id = msg.replyId ?? null;
    const norm = normalize(raw);
    if (!id && /^\d{1,2}$/.test(norm) && session.data?.options?.length) {
      const idx = Number(norm) - 1;
      if (idx >= 0 && idx < session.data.options.length) id = session.data.options[idx];
    }
    return { id, raw, norm };
  }

  const firstName = (name) => (name ? name.trim().split(/\s+/)[0] : '');

  // ── telas ─────────────────────────────────────────────────
  function showMenu(phone, name, intro) {
    const hello = intro ?? `Olá${firstName(name) ? `, ${firstName(name)}` : ''}! 🍊 Eu sou o assistente virtual do *${bar.name}*.`;
    return ask(phone, 'menu', {}, list(`${hello}\n\nComo posso te ajudar?`, 'Ver opções', MENU_ROWS));
  }

  function showInfo(phone) {
    const lines = [`📍 *${bar.name}*`, bar.address];
    if (bar.mapsUrl) lines.push(bar.mapsUrl);
    lines.push('', '🕒 *Horário de funcionamento*', bar.openingHoursText);
    if (bar.menuUrl) lines.push('', `📖 Cardápio: ${bar.menuUrl}`);
    if (bar.instagram) lines.push(`📸 Instagram: ${bar.instagram}`);
    return ask(phone, 'menu', {}, buttons('Posso ajudar em algo mais?', [
      { id: 'menu_reservar', title: 'Fazer reserva' },
      { id: 'menu_home', title: 'Menu' },
    ]), text(lines.join('\n')));
  }

  function startReservation(phone, intro) {
    const t = clock();
    const dates = avail.dates(t);
    if (!dates.length) {
      save(phone, 'idle');
      return [text('Poxa, não temos horários disponíveis para reserva nos próximos dias 😕\nMas você pode vir sem reserva ou digitar *atendente* para falar com a equipe.')];
    }
    const rows = dates.slice(0, 10).map((d) => ({
      id: `date:${d}`,
      title: formatDate(d),
      description: d === t.date ? 'Hoje' : d === addDays(t.date, 1) ? 'Amanhã' : '',
    }));
    const msg = `${intro ? `${intro}\n\n` : ''}📅 Para qual dia é a reserva?\n\nEscolha na lista ou digite a data (ex: *${formatDate(dates.at(-1)).slice(5)}*).`;
    return ask(phone, 'res_date', {}, list(msg, 'Ver datas', rows));
  }

  function askPeople(phone, data) {
    save(phone, 'res_people', data);
    return [text(`Perfeito, *${formatDateLong(data.date)}* ✅\n\n👥 Para quantas pessoas? (digite só o número)`)];
  }

  function askTime(phone, data, slots) {
    const rows = slots.slice(0, 10).map((s) => ({ id: `time:${s}`, title: s }));
    const extra = slots.length > 10 ? `\nOutros horários: ${slots.slice(10).join(', ')} (é só digitar).` : '';
    return ask(phone, 'res_time', data, list(`🕒 Qual horário você prefere para ${plural(data.people, 'pessoa', 'pessoas')}?${extra}`, 'Ver horários', rows));
  }

  function askName(phone, data, profileName) {
    if (profileName) {
      return ask(phone, 'res_name', data, buttons(`📝 A reserva fica em nome de *${profileName}*?`, [
        { id: 'name_ok', title: 'Sim' },
        { id: 'name_other', title: 'Outro nome' },
      ]));
    }
    save(phone, 'res_name', { ...data, typing: true });
    return [text('📝 Em nome de quem fica a reserva?')];
  }

  function askNotes(phone, data) {
    return ask(phone, 'res_notes', data, buttons(
      'Alguma observação? 🎉 Aniversário, cadeirinha para bebê, preferência de mesa...\n\nDigite aqui ou toque em *Sem observações*.',
      [{ id: 'notes_none', title: 'Sem observações' }],
    ));
  }

  function summary(d) {
    return [
      `📅 *${formatDateLong(d.date)}* às *${d.time}*`,
      `👥 ${plural(d.people, 'pessoa', 'pessoas')}`,
      `📝 Em nome de *${d.name}*`,
      d.notes ? `💬 ${d.notes}` : null,
    ].filter(Boolean).join('\n');
  }

  function askConfirm(phone, data) {
    return ask(phone, 'res_confirm', data, buttons(`Confira sua reserva:\n\n${summary(data)}\n\nPosso confirmar?`, [
      { id: 'confirm_yes', title: '✅ Confirmar' },
      { id: 'confirm_restart', title: 'Alterar' },
      { id: 'confirm_exit', title: 'Desistir' },
    ]));
  }

  const upcoming = (phone) => { const t = clock(); return db.upcomingByPhone(phone, `${t.date} ${t.time}`); };

  function showMine(phone) {
    const res = upcoming(phone);
    if (!res.length) {
      return ask(phone, 'menu', {}, buttons('Você não tem reservas marcadas no momento.', [
        { id: 'menu_reservar', title: 'Fazer reserva' },
        { id: 'menu_home', title: 'Menu' },
      ]));
    }
    const lines = res.map((r) => `• *${formatDate(r.date)}* às *${r.time}* — ${plural(r.people, 'pessoa', 'pessoas')} (${r.code})`);
    return ask(phone, 'menu', {}, buttons(`Suas reservas:\n\n${lines.join('\n')}`, [
      { id: 'menu_reservar', title: 'Nova reserva' },
      { id: 'menu_cancelar', title: 'Cancelar uma' },
      { id: 'menu_home', title: 'Menu' },
    ]));
  }

  function startCancel(phone) {
    const res = upcoming(phone);
    if (!res.length) {
      save(phone, 'idle');
      return [text('Não encontrei reservas futuras neste número. Se reservou por outro telefone, digite *atendente* que a equipe te ajuda.')];
    }
    if (res.length === 1) return askCancelConfirm(phone, res[0]);
    const rows = res.slice(0, 10).map((r) => ({
      id: `cancel:${r.id}`, title: `${formatDate(r.date)} ${r.time}`, description: `${plural(r.people, 'pessoa', 'pessoas')} — ${r.code}`,
    }));
    return ask(phone, 'cancel_pick', {}, list('Qual reserva você quer cancelar?', 'Ver reservas', rows));
  }

  function askCancelConfirm(phone, r) {
    return ask(phone, 'cancel_confirm', { id: r.id }, buttons(
      `Cancelar a reserva de *${formatDateLong(r.date)}* às *${r.time}* (${plural(r.people, 'pessoa', 'pessoas')})?`,
      [{ id: 'cancel_yes', title: 'Sim, cancelar' }, { id: 'cancel_no', title: 'Não' }],
    ));
  }

  async function startHandoff(phone, name) {
    const until = now() + (bar.handoffHours ?? 2) * 3600e3;
    db.saveSession(phone, 'handoff', {}, until);
    await notifyStaff(`🙋 *Cliente pediu atendente*\n${name || 'Sem nome'} — +${phone}\nhttps://wa.me/${phone}\nResponda pelo painel /admin.`);
    return [text('Certo! 🙌 Já chamei alguém da nossa equipe, que vai te responder por aqui em breve.\n\n(Se quiser voltar ao assistente, digite *menu*.)')];
  }

  // ── fluxo ─────────────────────────────────────────────────
  function routeMenu(phone, name, id) {
    switch (id) {
      case 'menu_reservar': return startReservation(phone);
      case 'menu_minhas': return showMine(phone);
      case 'menu_cancelar': return startCancel(phone);
      case 'menu_info': return showInfo(phone);
      case 'menu_atendente': return startHandoff(phone, name);
      case 'menu_home': return showMenu(phone, name, 'Claro!');
      default: return null;
    }
  }

  function keywordIntent(norm) {
    if (/atendente|humano|pessoa real|falar com alguem/.test(norm)) return 'menu_atendente';
    if (/cancel|desmarc/.test(norm)) return 'menu_cancelar';
    if (/minhas reservas|minha reserva/.test(norm)) return 'menu_minhas';
    if (/reserv|mesa|agendar/.test(norm)) return 'menu_reservar';
    if (/endereco|onde fica|localiza|horario|funciona|abre|cardapio|menu do bar/.test(norm)) return 'menu_info';
    return null;
  }

  const handlers = {
    async idle(s, inp, msg) {
      const intent = keywordIntent(inp.norm);
      return intent ? routeMenu(s.phone, msg.name, intent) : showMenu(s.phone, msg.name);
    },

    async menu(s, inp, msg) {
      const id = inp.id ?? keywordIntent(inp.norm);
      return (await routeMenu(s.phone, msg.name, id)) ?? showMenu(s.phone, msg.name, 'Desculpe, não entendi 🤔');
    },

    async res_date(s, inp) {
      const t = clock();
      const date = inp.id?.startsWith('date:') ? inp.id.slice(5) : parseUserDate(inp.raw, t.date);
      if (!date) return [text('Não consegui entender a data 🤔 Escolha na lista ou digite no formato *dia/mês* (ex: 20/12).')];
      if (date < t.date) return [text('Essa data já passou 😅 Escolha uma data a partir de hoje.')];
      if (date > avail.lastDate(t)) return [text(`Aceitamos reservas para até ${bar.daysAhead} dias à frente. Para datas mais distantes, digite *atendente*.`)];
      if (!avail.isOpenDay(date)) return [text(`Não abrimos para reservas em *${formatDateLong(date)}*. Escolha outro dia, por favor.`)];
      if (!avail.slots(date, 1, t).length) return [text(`Não temos mais horários livres em *${formatDateLong(date)}* 😕 Escolha outro dia, por favor.`)];
      return askPeople(s.phone, { date });
    },

    async res_people(s, inp) {
      const m = inp.norm.match(/\d+/);
      const people = m ? Number(m[0]) : NaN;
      if (!people || people < 1) return [text('Me diz só o número de pessoas, por favor (ex: *4*).')];
      if (people > bar.maxPartySize) {
        return ask(s.phone, 'menu', {}, buttons(
          `Para grupos com mais de ${bar.maxPartySize} pessoas, nossa equipe organiza tudo pessoalmente 🥂`,
          [{ id: 'menu_atendente', title: 'Falar c/ atendente' }, { id: 'menu_reservar', title: 'Mudar reserva' }],
        ));
      }
      const data = { ...s.data, people };
      delete data.options;
      const slots = avail.slots(data.date, people, clock());
      if (!slots.length) return startReservation(s.phone, `Poxa, não temos mais mesa para ${plural(people, 'pessoa', 'pessoas')} em ${formatDate(data.date)} 😕`);
      return askTime(s.phone, data, slots);
    },

    async res_time(s, inp, msg) {
      const slots = avail.slots(s.data.date, s.data.people, clock());
      let time = inp.id?.startsWith('time:') ? inp.id.slice(5) : parseUserTime(inp.raw);
      if (time && !slots.includes(time)) {
        const pm = `${String(Number(time.slice(0, 2)) + 12).padStart(2, '0')}${time.slice(2)}`; // "8h" → 20:00
        if (minutesOf(time) < 12 * 60 && slots.includes(pm)) time = pm;
      }
      if (!time || !slots.includes(time)) {
        if (!slots.length) return startReservation(s.phone, 'Os horários desse dia acabaram de esgotar 😕');
        return [text(`Esse horário não está disponível. Opções livres: ${slots.join(', ')}`)];
      }
      const { options, ...data } = s.data;
      return askName(s.phone, { ...data, time }, msg.name);
    },

    async res_name(s, inp, msg) {
      const { options, typing, ...data } = s.data;
      if (inp.id === 'name_ok' && msg.name) return askNotes(s.phone, { ...data, name: msg.name });
      if (inp.id === 'name_other' || (!typing && ['nao', 'n'].includes(inp.norm))) {
        save(s.phone, 'res_name', { ...data, typing: true });
        return [text('Sem problemas! Digite o nome para a reserva:')];
      }
      if (['sim', 's', 'pode', 'isso'].includes(inp.norm) && msg.name) return askNotes(s.phone, { ...data, name: msg.name });
      const name = inp.raw.replace(/\s+/g, ' ').slice(0, 60);
      if (name.length < 2) return [text('Digite o nome para a reserva, por favor:')];
      return askNotes(s.phone, { ...data, name });
    },

    async res_notes(s, inp) {
      const { options, ...data } = s.data;
      const none = inp.id === 'notes_none' || NO_WORDS.has(inp.norm);
      return askConfirm(s.phone, { ...data, notes: none ? '' : inp.raw.slice(0, 200) });
    },

    async res_confirm(s, inp, msg) {
      const { options, ...data } = s.data;
      const id = inp.id ?? (['sim', 's', 'confirmar', 'confirmo', 'pode', 'ok'].includes(inp.norm) ? 'confirm_yes' : null);
      if (id === 'confirm_restart') return startReservation(s.phone, 'Vamos lá de novo!');
      if (id === 'confirm_exit') { save(s.phone, 'idle'); return [text('Tudo bem, a reserva não foi feita. Quando quiser, é só chamar! 🍊')]; }
      if (id !== 'confirm_yes') return askConfirm(s.phone, data);

      // Revalida: alguém pode ter reservado o último lugar enquanto o cliente decidia.
      const slots = avail.slots(data.date, data.people, clock());
      if (!slots.includes(data.time)) {
        if (!slots.length) return startReservation(s.phone, 'Que pena, esse dia acabou de lotar 😕');
        return askTime(s.phone, data, slots);
      }
      const r = db.createReservation({ phone: s.phone, name: data.name, people: data.people, date: data.date, time: data.time, notes: data.notes });
      save(s.phone, 'idle');
      await notifyStaff(`🍊 *Nova reserva ${r.code}*\n${summary(r)}\n📱 +${s.phone}`);
      return [text([
        `Reserva confirmada! 🎉 Código *${r.code}*`,
        '',
        summary(r),
        '',
        `⏱️ Seguramos a mesa por até ${bar.toleranceMinutes} minutos após o horário.`,
        'Se precisar desmarcar, é só mandar *cancelar* aqui.',
        '',
        `Te esperamos no ${bar.name}! 🧡`,
      ].join('\n'))];
    },

    async cancel_pick(s, inp) {
      const id = inp.id?.startsWith('cancel:') ? Number(inp.id.slice(7)) : null;
      const r = id && db.getReservation(id);
      if (!r || r.phone !== s.phone || r.status !== 'confirmada') return [text('Escolha uma das reservas da lista, por favor (ou digite *menu*).')];
      return askCancelConfirm(s.phone, r);
    },

    async cancel_confirm(s, inp, msg) {
      const id = inp.id ?? (['sim', 's'].includes(inp.norm) ? 'cancel_yes' : ['nao', 'n'].includes(inp.norm) ? 'cancel_no' : null);
      if (id === 'cancel_no') return showMenu(s.phone, msg.name, 'Ok, sua reserva continua de pé! 👍');
      if (id !== 'cancel_yes') return [text('Toque em *Sim, cancelar* ou *Não*.')];
      const r = db.getReservation(s.data.id);
      save(s.phone, 'idle');
      if (!r || r.phone !== s.phone || r.status !== 'confirmada') return [text('Essa reserva já não está ativa.')];
      db.setStatus(r.id, 'cancelada');
      await notifyStaff(`❌ *Reserva cancelada ${r.code}*\n${summary(r)}\n📱 +${s.phone}`);
      return [text(`Reserva *${r.code}* cancelada. Obrigado por avisar! 🧡\nQuando quiser marcar de novo, é só mandar *reserva*.`)];
    },
  };

  /**
   * Processa uma mensagem recebida e devolve a lista de respostas.
   * @param {{ phone: string, name?: string, text?: string, replyId?: string, unsupported?: boolean }} msg
   */
  async function handle(msg) {
    const session = db.getSession(msg.phone);
    const inp = resolveInput(msg, session);

    if (session.state === 'handoff') {
      const active = session.handoffUntil && now() < session.handoffUntil;
      if (active && inp.norm !== 'menu') return []; // equipe está atendendo: o robô fica quieto
      if (!active && inp.norm !== 'menu') {
        save(msg.phone, 'idle');
        return handlers.idle({ ...session, state: 'idle', data: {} }, inp, msg);
      }
    }

    if (msg.unsupported && !inp.raw && !inp.id) {
      return [text('Por enquanto eu só entendo mensagens de texto 🙂 Digite *menu* para ver as opções ou *atendente* para falar com a equipe.')];
    }
    if (!inp.id && RESET_WORDS.has(inp.norm)) return showMenu(msg.phone, msg.name);

    // "cancelar"/"atendente" funcionam em qualquer etapa
    if (!inp.id && session.state !== 'idle' && session.state !== 'menu' && !session.data?.typing) {
      const intent = keywordIntent(inp.norm);
      if (intent === 'menu_atendente') return startHandoff(msg.phone, msg.name);
      if (intent === 'menu_cancelar' && !session.state.startsWith('cancel')) return startCancel(msg.phone);
    }

    const handler = handlers[session.state] ?? handlers.idle;
    return handler(session, inp, msg);
  }

  return { handle };
}
