# 🍊 Robô de reservas no WhatsApp — Tangerina Gastro Bar

O robô atende os clientes no WhatsApp do bar e faz as reservas sozinho. A equipe acompanha tudo por um painel web (`/admin`).

**O que o cliente consegue fazer pelo WhatsApp**
- **Reservar:** escolhe o dia, o nº de pessoas, o horário, o nome e uma observação, e recebe um código de confirmação (ex.: `TG-6MBF`).
- **Ver** as próprias reservas e **cancelar** alguma delas.
- **Consultar** endereço, horário de funcionamento e cardápio.
- **Pedir um atendente.** Enquanto a equipe responde, o robô fica em silêncio.
- Escrever do jeito que quiser: *"quero reservar"*, *"amanhã"*, *"sábado"*, *"20/12"*, *"8h"*, *"cancelar"*, *"menu"*.

**O que a equipe faz no painel `/admin`** (funciona no celular)
- Ver a agenda do dia com o total de reservas e de pessoas esperadas.
- Marcar cada reserva como *Chegou*, *Não veio* ou *Cancelar*. Ao cancelar, o cliente recebe um aviso no WhatsApp.
- Responder pelo painel os clientes que pediram atendente e depois devolver a conversa ao robô.
- Lançar reservas recebidas por telefone ou no balcão.

**Proteções**
- O robô respeita a lotação por horário e a antecedência mínima.
- Não aceita reservas em dias fechados nem em feriados.
- Grupos grandes são encaminhados para a equipe.
- A equipe recebe aviso no WhatsApp de cada reserva nova ou cancelada.
- O cliente recebe um lembrete algumas horas antes da reserva (opcional).

---

## 1. Testar agora, sem WhatsApp

Precisa do Node.js 22.13 ou mais novo. O projeto não tem nenhuma dependência para instalar.

```bash
npm run simular   # você conversa com o robô pelo terminal
npm test          # roda os testes automáticos
```

## 2. Ajustar os dados do bar

Edite `config/bar.json`:

| Campo | O que é |
|---|---|
| `address`, `mapsUrl`, `menuUrl`, `instagram`, `openingHoursText` | Informações mostradas ao cliente |
| `slots` | Horários de reserva por dia da semana (`"0"` = domingo … `"6"` = sábado). Use `[]` para dia fechado |
| `closedDates` | Feriados e datas fechadas (`AAAA-MM-DD`) |
| `capacityPerSlot` | Máximo de pessoas reservadas no mesmo horário |
| `maxPartySize` | Acima disso, o grupo é encaminhado para um atendente |
| `daysAhead` | Até quantos dias à frente o cliente pode reservar |
| `minAdvanceMinutes` | Antecedência mínima para reservar no mesmo dia |
| `toleranceMinutes`, `handoffHours`, `reminderHoursBefore` | Tolerância de atraso; quanto tempo o robô fica em silêncio quando o cliente pede atendente; quantas horas antes vai o lembrete |

⚠️ Os valores que estão lá agora são **exemplos** (endereço, horários, capacidade). Troque pelos dados reais.

## 3. Conectar ao WhatsApp (WhatsApp Cloud API da Meta)

1. Crie uma conta em **business.facebook.com** e um app do tipo *Business* em **developers.facebook.com**. Depois adicione o produto **WhatsApp** ao app.
2. Em *WhatsApp → Configuração da API*, cadastre e verifique o número do bar. Copie o **ID do número de telefone**.
3. Gere um **token permanente**. O caminho é *Business Manager → Usuários do sistema → Gerar token*, com as permissões `whatsapp_business_messaging` e `whatsapp_business_management`.
4. Em *Configurações do app → Básico*, copie a **Chave secreta do app**.
5. Copie `.env.example` para `.env` e preencha os valores.
6. Publique o servidor num endereço **HTTPS** (veja a seção 5).
7. No painel do app da Meta, vá em *WhatsApp → Configuração → Webhook*:
   - URL de callback: `https://SEU-DOMINIO/webhook`
   - Token de verificação: o mesmo valor de `WHATSAPP_VERIFY_TOKEN`
   - Assine o campo **messages**.

> **O número do bar no app do WhatsApp:** um número ligado à API normalmente sai do app WhatsApp Business. Há duas saídas:
> - Ativar a **coexistência** da Meta, que permite usar o app e a API no mesmo número.
> - Atender só pelo painel `/admin`, que já mostra as conversas e permite responder por lá.

**Custos:** responder clientes que escreveram para o bar nas últimas 24h é gratuito. Os lembretes usam modelos de mensagem do tipo *utilidade*, que são cobrados pela Meta por mensagem, com valores baixos no Brasil.

## 4. Lembretes (opcional)

Fora da janela de 24h, a Meta só aceita mensagens feitas a partir de **modelos aprovados**.

1. Em *WhatsApp → Modelos de mensagem*, crie um modelo:
   - Nome: `lembrete_reserva`
   - Categoria: **Utilidade**
   - Idioma: Português (BR)
   - Texto: `Olá, {{1}}! Passando para lembrar da sua reserva no Tangerina Gastro Bar: {{2}}, às {{3}}, para {{4}} pessoas. Se não puder vir, é só responder *cancelar*. Até logo! 🍊`
2. Depois que o modelo for aprovado, coloque `REMINDER_TEMPLATE=lembrete_reserva` no `.env`.

**Avisos para a equipe:** a Meta só entrega os avisos de nova reserva se o celular da equipe (configurado em `STAFF_PHONES`) tiver mandado alguma mensagem para o número do bar nas últimas 24h. Na prática, peça que a equipe mande um "oi" ao robô no começo de cada turno. Se não fizer isso, o painel continua mostrando tudo normalmente.

## 5. Publicar o servidor

Funciona em qualquer serviço que rode Node 22 e tenha **disco persistente**, porque o banco de dados SQLite fica em `DB_PATH`. Exemplos: Railway, Render com disco, Fly.io ou uma VPS.

- Comando de início: `npm start`
- Variáveis de ambiente: as do `.env.example`
- Painel: `https://SEU-DOMINIO/admin`, com o usuário e a senha definidos em `ADMIN_USER` e `ADMIN_PASSWORD`

## Estrutura

```
config/bar.json        dados e regras do bar
src/bot.js             conversa (máquina de estados)
src/availability.js    datas e horários livres
src/server.js          webhook da Meta + painel /admin
src/admin.js           HTML do painel
src/whatsapp.js        envio pela Cloud API
src/reminders.js       lembretes automáticos
src/db.js              banco SQLite (node:sqlite)
scripts/simulate.js    simulador no terminal
test/                  testes automáticos
```
