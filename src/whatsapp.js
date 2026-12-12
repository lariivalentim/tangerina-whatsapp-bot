// Envio de mensagens pela WhatsApp Cloud API (Meta).
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function toPayload(to, reply) {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
  switch (reply.type) {
    case 'buttons':
      return { ...base, type: 'interactive', interactive: {
        type: 'button',
        body: { text: cut(reply.text, 1024) },
        action: { buttons: reply.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: cut(b.title, 20) } })) },
      } };
    case 'list':
      return { ...base, type: 'interactive', interactive: {
        type: 'list',
        body: { text: cut(reply.text, 1024) },
        action: {
          button: cut(reply.button, 20),
          sections: [{ title: 'Opções', rows: reply.rows.slice(0, 10).map((r) => ({
            id: r.id, title: cut(r.title, 24), ...(r.description ? { description: cut(r.description, 72) } : {}),
          })) }],
        },
      } };
    case 'template':
      return { ...base, type: 'template', template: {
        name: reply.name, language: { code: reply.lang },
        components: reply.params?.length ? [{ type: 'body', parameters: reply.params.map((t) => ({ type: 'text', text: String(t) })) }] : [],
      } };
    default:
      return { ...base, type: 'text', text: { body: cut(reply.text, 4096), preview_url: true } };
  }
}

/** Texto equivalente (para log, simulador e histórico do painel). */
export function toPlainText(reply) {
  if (reply.type === 'buttons') return `${reply.text}\n${reply.buttons.map((b, i) => `  [${i + 1}] ${b.title}`).join('\n')}`;
  if (reply.type === 'list') return `${reply.text}\n${reply.rows.map((r, i) => `  ${i + 1}. ${r.title}${r.description ? ` — ${r.description}` : ''}`).join('\n')}`;
  if (reply.type === 'template') return `[modelo ${reply.name}] ${reply.params?.join(' | ') ?? ''}`;
  return reply.text;
}

export function createWhatsApp({ token, phoneNumberId, apiVersion, dryRun }) {
  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  async function post(body) {
    if (dryRun) { console.log('[dry-run] →', body.to ?? '(lido)', JSON.stringify(body).slice(0, 300)); return { ok: true }; }
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`WhatsApp API ${res.status}: ${json?.error?.message ?? 'erro desconhecido'}`);
      err.details = json?.error;
      throw err;
    }
    return json;
  }

  return {
    send: (to, reply) => post(toPayload(to, reply)),
    markRead: (messageId) => post({ messaging_product: 'whatsapp', status: 'read', message_id: messageId }).catch(() => {}),
  };
}
