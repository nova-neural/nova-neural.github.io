import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return json({ error: "Войди в аккаунт MAVYREN AI, чтобы активировать промокод." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("MAVYREN promo function secrets are incomplete.");
    return json({ error: "Сервер промокодов не настроен." }, 500);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) {
    return json({ error: "Сессия недействительна. Войди в аккаунт ещё раз." }, 401);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Некорректный запрос." }, 400);
  }

  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!code || code.length > 40 || !/^[A-Z0-9_-]+$/.test(code)) {
    return json({ error: "Введи корректный промокод." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.rpc("nova_redeem_promo", {
    p_user_id: authData.user.id,
    p_code: code,
  });

  if (error) {
    console.error("MAVYREN promo redemption failed:", error.message);
    return json({ error: "Не удалось активировать промокод. Попробуй позже." }, 500);
  }

  if (!data?.success) {
    const messages: Record<string, string> = {
      invalid_code: "Такого промокода нет или он отключён.",
      promo_limit_reached: "Лимит активаций этого промокода уже исчерпан.",
      already_redeemed: "Ты уже активировал этот промокод.",
      not_authenticated: "Войди в аккаунт MAVYREN AI.",
    };
    const reason = String(data?.error || "invalid_code");
    const status = reason === "already_redeemed" ? 409 : reason === "promo_limit_reached" ? 410 : 400;
    return json({ error: messages[reason] || "Не удалось активировать промокод." }, status);
  }

  const creditedTokens = Number(data.bonus_tokens);
  const formattedTokens = Number.isSafeInteger(creditedTokens) && creditedTokens >= 0
    ? new Intl.NumberFormat("ru-RU").format(creditedTokens)
    : "указанный бонус";

  return json({
    success: true,
    message: `Промокод активирован! На аккаунт начислено ${formattedTokens} бонусных токенов.`,
    quota: {
      limit_tokens: data.limit_tokens,
      used_tokens: data.used_tokens,
      reserved_tokens: data.reserved_tokens,
      promo_tokens: data.promo_tokens,
      reserved_promo_tokens: data.reserved_promo_tokens,
      monthly_remaining_tokens: data.monthly_remaining_tokens,
      promo_remaining_tokens: data.promo_remaining_tokens,
      remaining_tokens: data.remaining_tokens,
      period_start: data.period_start,
    },
  });
});
