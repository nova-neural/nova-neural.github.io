import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  formatTokenAmount, generateLinkCode, normalizeLinkCode,
  normalizePromoCode, parseTelegramCommand,
} from "./core.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://nova-neural.github.io",
  "https://apa768799-coder.github.io",
]);
const MONTHLY_LIMIT = 100000;
const SENIOR_LIMIT = 1000000;
const CODE_TTL_MS = 10 * 60 * 1000;
const KEYBOARD = {
  keyboard: [
    [{ text: "💳 Баланс" }, { text: "🎟 Активировать промокод" }],
    [{ text: "🛍 Тарифы" }, { text: "🔗 Инструкция" }],
    [{ text: "📄 Условия" }, { text: "🆘 Поддержка" }],
    [{ text: "ℹ️ Помощь" }, { text: "🔓 Отвязать" }],
  ],
  resize_keyboard: true,
  input_field_placeholder: "Выбери действие",
};

function headers(origin) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.has(origin) ? origin : "https://nova-neural.github.io",
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(data, status = 200, origin = null) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers(origin), "Content-Type": "application/json" } });
}
function equalSecret(a, b) {
  const x = new TextEncoder().encode(a || "");
  const y = new TextEncoder().encode(b || "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}
function adminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase server credentials are missing.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function hashCode(code) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function createLinkCode(req, origin) {
  const accessToken = (req.headers.get("Authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!accessToken) return json({ error: "Сначала войди в аккаунт MAVYREN AI." }, 401, origin);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const webhookSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
  if (!url || !anonKey || !Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) {
    return json({ error: "Сервер Telegram Store ещё не настроен." }, 503, origin);
  }
  if (!botToken || !webhookSecret) {
    return json({ error: "Telegram-бот ещё не подключён. Сначала заверши настройку бота." }, 503, origin);
  }
  const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(accessToken);
  if (authError || !authData.user) return json({ error: "Сессия MAVYREN AI недействительна. Войди снова." }, 401, origin);

  const admin = adminClient();
  const { data: link, error: lookupError } = await admin.from("nova_telegram_links")
    .select("telegram_user_id").eq("user_id", authData.user.id).maybeSingle();
  if (lookupError) {
    console.error("Telegram link lookup failed:", lookupError.message);
    return json({ error: "Не удалось проверить привязку Telegram." }, 500, origin);
  }
  if (link) return json({ error: "Telegram уже привязан. Сначала отправь боту /unlink." }, 409, origin);

  const { error: deleteError } = await admin.from("nova_telegram_link_codes")
    .delete().eq("user_id", authData.user.id).is("consumed_at", null);
  if (deleteError) {
    console.error("Old Telegram code cleanup failed:", deleteError.message);
    return json({ error: "Не удалось подготовить код привязки." }, 500, origin);
  }

  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const code = generateLinkCode(bytes);
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  const { error: insertError } = await admin.from("nova_telegram_link_codes").insert({
    code_hash: await hashCode(code), user_id: authData.user.id, expires_at: expiresAt,
  });
  if (insertError) {
    console.error("Telegram link-code insert failed:", insertError.message);
    return json({ error: "Не удалось создать код привязки. Попробуй ещё раз." }, 500, origin);
  }
  const rawUsername = (Deno.env.get("TELEGRAM_BOT_USERNAME") || "").replace(/^@/, "");
  const botUsername = /^[A-Za-z0-9_]{5,32}$/.test(rawUsername) ? rawUsername : null;
  return json({ success: true, code, expires_at: expiresAt, bot_username: botUsername }, 200, origin);
}

async function telegramApi(method, body) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("Bot token is not configured.");
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true) {
    console.error("Telegram API failed:", method, response.status);
    throw new Error("Telegram API request failed.");
  }
  return payload.result;
}
async function sendMessage(chatId, text, withKeyboard = false) {
  await telegramApi("sendMessage", {
    chat_id: String(chatId), text: String(text).slice(0, 3900),
    ...(withKeyboard ? { reply_markup: KEYBOARD } : {}),
    disable_web_page_preview: true,
  });
}
async function linkedUser(admin, telegramUserId) {
  const { data, error } = await admin.from("nova_telegram_links").select("user_id")
    .eq("telegram_user_id", String(telegramUserId)).maybeSingle();
  if (error) throw error;
  return data?.user_id || null;
}
async function linkAccount(admin, message, args) {
  const code = normalizeLinkCode(args[0]);
  if (!code || args.length !== 1) {
    await sendMessage(message.chat.id, "Код должен состоять из 10 символов. Создай его на сайте MAVYREN AI и отправь: /link КОД");
    return;
  }
  const { data, error } = await admin.rpc("nova_consume_telegram_link_code", {
    p_code_hash: await hashCode(code),
    p_telegram_user_id: String(message.from.id),
    p_telegram_username: typeof message.from.username === "string" ? message.from.username.slice(0, 64) : null,
  });
  if (error) {
    console.error("Telegram account-link RPC failed:", error.message);
    await sendMessage(message.chat.id, "Не удалось связать аккаунты. Создай новый код и попробуй снова.");
    return;
  }
  if (!data?.success) {
    const reason = String(data?.error || "invalid_code");
    await sendMessage(message.chat.id, reason === "already_linked"
      ? "Этот аккаунт MAVYREN или Telegram уже привязан. Отвяжи текущую связку командой /unlink."
      : "Код недействителен, истёк или уже использован. Создай новый код в MAVYREN AI.");
    return;
  }
  await sendMessage(message.chat.id, "Готово! Telegram связан с твоим аккаунтом MAVYREN AI. Теперь доступны /balance и /promo КОД.", true);
}
async function unlinkAccount(admin, message) {
  const id = String(message.from.id);
  const { data: current, error: lookupError } = await admin.from("nova_telegram_links")
    .select("user_id").eq("telegram_user_id", id).maybeSingle();
  if (lookupError) throw lookupError;
  if (!current) {
    await sendMessage(message.chat.id, "Этот Telegram ещё не связан с MAVYREN AI.");
    return;
  }
  const { error: codeError } = await admin.from("nova_telegram_link_codes")
    .delete().eq("user_id", current.user_id).is("consumed_at", null);
  if (codeError) throw codeError;
  const { error } = await admin.from("nova_telegram_links").delete().eq("telegram_user_id", id);
  if (error) throw error;
  await sendMessage(message.chat.id, "Telegram отвязан. Баланс и данные аккаунта MAVYREN AI не удалены.", true);
}
async function showBalance(admin, message, userId) {
  const now = new Date();
  const period = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const { data: role, error: roleError } = await admin.from("nova_admin_users")
    .select("role").eq("user_id", userId).maybeSingle();
  if (roleError) throw roleError;
  const limit = role?.role === "senior" ? SENIOR_LIMIT : MONTHLY_LIMIT;
  const { error: initError } = await admin.from("nova_token_usage").upsert({
    user_id: userId, period_start: period, used_tokens: 0,
    reserved_tokens: 0, reserved_promo_tokens: 0,
  }, { onConflict: "user_id", ignoreDuplicates: true });
  if (initError) throw initError;
  const { data: row, error } = await admin.from("nova_token_usage")
    .select("period_start,used_tokens,reserved_tokens,promo_tokens,reserved_promo_tokens")
    .eq("user_id", userId).maybeSingle();
  if (error || !row) throw error || new Error("MAVYREN balance row missing.");
  const reset = row.period_start !== period;
  if (reset) {
    const { error: resetError } = await admin.from("nova_token_usage")
      .update({
        period_start: period,
        used_tokens: 0,
        reserved_tokens: 0,
        reserved_promo_tokens: 0,
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId);
    if (resetError) throw resetError;
  }
  const used = reset ? 0 : Number(row.used_tokens) || 0;
  const reserved = reset ? 0 : Number(row.reserved_tokens) || 0;
  const promo = Number(row.promo_tokens) || 0;
  const reservedPromo = reset ? 0 : Number(row.reserved_promo_tokens) || 0;
  const monthLeft = Math.max(0, limit - used - reserved);
  const promoLeft = Math.max(0, promo - reservedPromo);
  await sendMessage(message.chat.id,
    "Баланс MAVYREN AI\nМесячный лимит: " + formatTokenAmount(limit) +
    "\nИспользовано: " + formatTokenAmount(used + reserved) +
    "\nОстаток месяца: " + formatTokenAmount(monthLeft) +
    "\nБонусные токены: " + formatTokenAmount(promoLeft) +
    "\nВсего доступно: " + formatTokenAmount(monthLeft + promoLeft), true);
}
async function redeemPromo(admin, message, userId, args) {
  const code = normalizePromoCode(args[0]);
  if (!code || args.length !== 1) {
    await sendMessage(message.chat.id, "Отправь промокод командой: /promo КОД");
    return;
  }
  const { data, error } = await admin.rpc("nova_redeem_promo", { p_user_id: userId, p_code: code });
  if (error) {
    console.error("Telegram promo redemption failed:", error.message);
    await sendMessage(message.chat.id, "Не удалось активировать промокод. Попробуй позже.");
    return;
  }
  if (!data?.success) {
    const messages = {
      invalid_code: "Промокод не найден или отключён.",
      promo_limit_reached: "Лимит активаций промокода исчерпан.",
      already_redeemed: "Ты уже активировал этот промокод в своём аккаунте.",
    };
    await sendMessage(message.chat.id, messages[String(data?.error)] || "Не удалось активировать промокод.");
    return;
  }
  await sendMessage(message.chat.id,
    "Промокод активирован! Начислено " + formatTokenAmount(data.bonus_tokens) +
    " бонусных токенов.\nВсего доступно: " + formatTokenAmount(data.remaining_tokens) + ".", true);
}
async function handleMessage(admin, message) {
  if (!message?.chat || !message?.from || message.chat.type !== "private") return;
  const parsed = parseTelegramCommand(message.text);
  const { command, args } = parsed;
  if (command === "start") {
    const userId = await linkedUser(admin, message.from.id);
    await sendMessage(message.chat.id, userId
      ? "С возвращением в MAVYREN AI Store!\nИспользуй /balance, /promo КОД или /help."
      : "Привет! Это MAVYREN AI Store.\n\n1. Войди на сайте MAVYREN AI.\n2. Открой настройки аккаунта и создай код Telegram.\n3. Отправь сюда /link КОД.\n\nКод действует 10 минут и используется один раз.", true);
    return;
  }
  if (command === "help") {
    await sendMessage(message.chat.id,
      "Команды MAVYREN AI Store:\n/balance — баланс токенов\n/promo КОД — активировать промокод\n/link КОД — связать аккаунт\n/unlink — отвязать Telegram\n/privacy — данные привязки\n/terms — условия\n/support — поддержка\n/store — тарифы", true);
    return;
  }
  if (command === "privacy") {
    await sendMessage(message.chat.id,
      "Для связи хранятся Telegram ID, необязательный username, ID аккаунта MAVYREN AI и дата привязки. Сообщения, контакты и телефон не сохраняются. Команда /unlink удаляет связку.");
    return;
  }
  if (command === "terms") {
    await sendMessage(message.chat.id,
      "Условия использования MAVYREN AI: https://nova-neural.github.io/public-offer.html\nПолитика конфиденциальности: https://nova-neural.github.io/privacy-policy.html");
    return;
  }
  if (command === "support") {
    await sendMessage(message.chat.id,
      "Поддержка MAVYREN AI: @s1plyit\nОплата в боте пока отключена. Не отправляй пароли, банковские данные и коды подтверждения.");
    return;
  }
  if (command === "store") {
    await sendMessage(message.chat.id,
      "MAVYREN Million\n1 000 000 токенов — 50 ₽\nСтатус: скоро. Приём оплаты пока отключён. Не переводи деньги на личные карты и не отправляй платёжные данные.");
    return;
  }
  if (command === "paysupport") {
    await sendMessage(message.chat.id,
      "Покупки пока отключены. За информацией об оплате можно обратиться в @s1plyit. Не отправляй банковские данные или коды подтверждения.");
    return;
  }
  if (command === "link_help") {
    await sendMessage(message.chat.id,
      "На сайте MAVYREN AI войди в аккаунт, открой настройки аккаунта и нажми «Создать код Telegram». Затем отправь сюда /link КОД.");
    return;
  }
  if (command === "link") {
    await linkAccount(admin, message, args);
    return;
  }
  if (command === "unlink") {
    await unlinkAccount(admin, message);
    return;
  }
  if (command === "promo_prompt") {
    await sendMessage(message.chat.id, "Отправь промокод командой: /promo КОД");
    return;
  }
  const userId = await linkedUser(admin, message.from.id);
  if (!userId) {
    await sendMessage(message.chat.id,
      "Сначала свяжи аккаунт MAVYREN AI: создай код в настройках сайта и отправь /link КОД.");
    return;
  }
  if (command === "balance") {
    await showBalance(admin, message, userId);
    return;
  }
  if (command === "promo") {
    await redeemPromo(admin, message, userId, args);
    return;
  }
  await sendMessage(message.chat.id,
    "Я понимаю команды /balance, /promo КОД, /link КОД, /unlink, /terms, /support и /help. Нажми «Помощь» для списка команд.", true);
}

async function handleWebhook(req) {
  const expected = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") || "";
  const provided = req.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!expected || !Deno.env.get("TELEGRAM_BOT_TOKEN")) return new Response("Bot is not configured.", { status: 503 });
  if (!equalSecret(provided, expected)) return new Response("Unauthorized", { status: 401 });
  const update = await req.json().catch(() => null);
  const updateId = Number(update?.update_id);
  if (!update || !Number.isSafeInteger(updateId) || updateId < 0) return new Response("Invalid update.", { status: 400 });

  const admin = adminClient();
  const { data: seen, error: seenError } = await admin.from("nova_telegram_updates")
    .select("update_id").eq("update_id", updateId).maybeSingle();
  if (seenError) return new Response("Database unavailable.", { status: 500 });
  if (seen) return new Response("OK", { status: 200 });
  try {
    if (update.message) await handleMessage(admin, update.message);
    const { error } = await admin.from("nova_telegram_updates").insert({ update_id: updateId });
    if (error && error.code !== "23505") throw error;
    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error("Telegram update failed:", error instanceof Error ? error.message : "unknown error");
    return new Response("Temporary failure.", { status: 500 });
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response("Forbidden", { status: 403 });
    return new Response("ok", { headers: headers(origin) });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403, origin);
  if (req.headers.has("X-Telegram-Bot-Api-Secret-Token")) return await handleWebhook(req);
  const body = await req.json().catch(() => null);
  if (body?.action !== "create_link_code") return json({ error: "Unknown action." }, 400, origin);
  return await createLinkCode(req, origin);
});
