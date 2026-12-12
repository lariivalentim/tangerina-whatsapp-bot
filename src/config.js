import { readFileSync } from 'node:fs';

try { process.loadEnvFile(new URL('../.env', import.meta.url).pathname); } catch { /* sem .env: usa variáveis do ambiente */ }

const env = (k, d = '') => (process.env[k] ?? d).trim();

export const bar = JSON.parse(readFileSync(new URL('../config/bar.json', import.meta.url), 'utf8'));

export const config = {
  port: Number(env('PORT', '3000')),
  dbPath: env('DB_PATH', './data/tangerina.db'),
  whatsapp: {
    token: env('WHATSAPP_TOKEN'),
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
    verifyToken: env('WHATSAPP_VERIFY_TOKEN'),
    appSecret: env('WHATSAPP_APP_SECRET'),
    apiVersion: env('WHATSAPP_API_VERSION', 'v21.0'),
  },
  staffPhones: env('STAFF_PHONES').split(',').map((s) => s.replace(/\D/g, '')).filter(Boolean),
  admin: { user: env('ADMIN_USER', 'tangerina'), password: env('ADMIN_PASSWORD') },
  reminder: { template: env('REMINDER_TEMPLATE'), lang: env('REMINDER_TEMPLATE_LANG', 'pt_BR') },
};

// Sem token = modo de teste: as mensagens são só impressas no console.
config.dryRun = !config.whatsapp.token || !config.whatsapp.phoneNumberId;
