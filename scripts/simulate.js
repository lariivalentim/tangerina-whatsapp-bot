// Converse com o robô pelo terminal, sem WhatsApp: npm run simular
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { bar } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { toPlainText } from '../src/whatsapp.js';

const db = openDb(process.env.SIM_DB ?? './data/simulador.db');
const phone = process.env.SIM_PHONE ?? '5511999990000';
const name = process.env.SIM_NAME ?? 'Cliente Teste';
const bot = createBot({ db, bar, notifyStaff: async (t) => console.log(`\n\x1b[2m[aviso p/ equipe] ${t.replace(/\n/g, ' | ')}\x1b[0m`) });

console.log(`🍊 Simulador do ${bar.name} — você é "${name}" (+${phone}).`);
console.log('Digite como se fosse no WhatsApp. Para tocar num botão/lista, digite o número da opção. Ctrl+C sai.\n');

const rl = readline.createInterface({ input: stdin, output: stdout });
for (;;) {
  const textIn = await rl.question('\x1b[32mvocê ›\x1b[0m ');
  const replies = await bot.handle({ phone, name, text: textIn });
  for (const r of replies) console.log(`\n\x1b[33mbot ›\x1b[0m ${toPlainText(r)}\n`);
  if (!replies.length) console.log('\x1b[2m(robô em silêncio — conversa com atendente)\x1b[0m');
}
