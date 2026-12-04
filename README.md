# Team Tornado – We Provide Solutions

Professional Telegram and Social Media Support Request portal featuring dedicated **Removal Request** and **Recovery Request** intake forms, real-time server-side **Telegram Bot API** dispatch, spam/rate-limit protection, and a private **Admin Dashboard**.

---

## 1. Environment Variables Setup

Create a `.env` file (or configure Secrets in your hosting platform) using `.env.example` as a template:

```env
TELEGRAM_BOT_TOKEN=your_botfather_token_here
TELEGRAM_ADMIN_CHAT_ID=your_telegram_admin_chat_id_here
ADMIN_PASSCODE=choose_a_strong_admin_passcode
```

> **Security Note:** Never expose `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, or `ADMIN_PASSCODE` in frontend JavaScript or HTML (`VITE_*` variables). All Telegram API requests run exclusively inside `server.ts`.

---

## 2. How to Configure Your Telegram Bot

### Step A: Create Your Bot via @BotFather
1. Open Telegram and start a chat with **[@BotFather](https://t.me/BotFather)**.
2. Send `/newbot` and follow the prompts to choose a display name (e.g., `Team Tornado Support Relay`) and username (ending in `bot`, e.g., `teamtornado_support_bot`).
3. Copy the **HTTP API Token** provided by `@BotFather` and set it as `TELEGRAM_BOT_TOKEN`.

### Step B: Find Your `TELEGRAM_ADMIN_CHAT_ID`
1. Open your new bot in Telegram and click **Start** (or send `/start`).
2. If sending alerts to your **personal admin chat**:
   - Message **[@userinfobot](https://t.me/userinfobot)** or **[@raw_data_bot](https://t.me/raw_data_bot)** to copy your numeric User ID (e.g., `123456789`).
   - Or open `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates` in your browser after sending `/start` to your bot and read `result[0].message.chat.id`.
3. If sending alerts to a **private Admin Group/Channel**:
   - Add your bot to the private group or channel as an Administrator.
   - Send a message in the group, then call `getUpdates` to copy the negative group chat ID (e.g., `-1001234567890`).
4. Set that ID as `TELEGRAM_ADMIN_CHAT_ID`.

---

## 3. Running Locally

```bash
npm install
npm run dev
```

The Express + Vite server listens on port `3000` (`http://localhost:3000`).

---

## 4. Production Build & Deployment

1. Build the frontend bundle:
   ```bash
   npm run build
   ```
2. Start the production server:
   ```bash
   npm start
   ```
3. Ensure `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, `ADMIN_PASSCODE`, `SUPABASE_PROJECT_ID` (or `SUPABASE_URL`), and `SUPABASE_SERVICE_ROLE_KEY` are configured in your secrets panel before deploying.
4. For the Private Admin Dashboard:
   - If `ADMIN_PASSCODE` is set on the server, sign in using that passcode.
   - If `ADMIN_PASSCODE` is not set yet, opening the **Admin** portal prompts for a one-time setup to claim and hash your passcode on the server.

---

## 5. Supabase-Only Backend Setup

1. Open **Supabase Dashboard → SQL Editor → New Query**, paste `supabase/schema.sql`, and run it.
2. (Optional for serverless `/api/*` on Supabase) Deploy the included Edge Function:
   ```bash
   supabase functions deploy api --no-verify-jwt
   ```
   Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, and `ADMIN_PASSCODE` in **Supabase Dashboard → Edge Functions → Secrets**, and set `VITE_API_BASE_URL=https://<project-id>.supabase.co/functions/v1/api` for static frontend builds.

