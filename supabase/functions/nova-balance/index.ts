import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_MONTHLY_LIMIT = 100000;
const SENIOR_MONTHLY_LIMIT = 1000000;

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
  if (!token) return json({ error: "Требуется вход в аккаунт MAVYREN AI." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("MAVYREN balance function secrets are incomplete.");
    return json({ error: "Сервер баланса не настроен." }, 500);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) {
    return json({ error: "Сессия недействительна. Войди в аккаунт ещё раз." }, 401);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: roleRow, error: roleLookupError } = await admin
    .from("nova_admin_users")
    .select("role")
    .eq("user_id", authData.user.id)
    .maybeSingle();
  if (roleLookupError) {
    console.error("MAVYREN role lookup failed:", roleLookupError.message);
    return json({ error: "Не удалось определить лимит токенов аккаунта." }, 500);
  }
  const monthlyLimit = roleRow?.role === "senior" ? SENIOR_MONTHLY_LIMIT : DEFAULT_MONTHLY_LIMIT;

  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);

  const { error: insertError } = await admin
    .from("nova_token_usage")
    .upsert(
      {
        user_id: authData.user.id,
        period_start: periodStart,
        used_tokens: 0,
        reserved_tokens: 0,
        reserved_promo_tokens: 0,
      },
      { onConflict: "user_id", ignoreDuplicates: true },
    );
  if (insertError) {
    console.error("Could not initialize MAVYREN token balance:", insertError.message);
    return json({ error: "Не удалось загрузить баланс токенов." }, 500);
  }

  const { data: row, error: readError } = await admin
    .from("nova_token_usage")
    .select("period_start, used_tokens, reserved_tokens, promo_tokens, reserved_promo_tokens")
    .eq("user_id", authData.user.id)
    .maybeSingle();

  if (readError || !row) {
    console.error("Could not read MAVYREN token balance:", readError?.message);
    return json({ error: "Не удалось прочитать баланс токенов." }, 500);
  }

  let used = Number(row.used_tokens) || 0;
  let reserved = Number(row.reserved_tokens) || 0;
  const promoTokens = Number(row.promo_tokens) || 0;
  let reservedPromo = Number(row.reserved_promo_tokens) || 0;
  if (row.period_start !== periodStart) {
    const { error: resetError } = await admin
      .from("nova_token_usage")
      .update({
        period_start: periodStart,
        used_tokens: 0,
        reserved_tokens: 0,
        reserved_promo_tokens: 0,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", authData.user.id);
    if (resetError) {
      console.error("Could not reset MAVYREN monthly balance:", resetError.message);
      return json({ error: "Не удалось обновить месячный баланс." }, 500);
    }
    used = 0;
    reserved = 0;
    reservedPromo = 0;
  }

  const monthlyRemaining = Math.max(0, monthlyLimit - used - reserved);
  const promoRemaining = Math.max(0, promoTokens - reservedPromo);
  return json({
    quota: {
      limit_tokens: monthlyLimit,
      used_tokens: used,
      reserved_tokens: reserved,
      promo_tokens: promoTokens,
      reserved_promo_tokens: reservedPromo,
      monthly_remaining_tokens: monthlyRemaining,
      promo_remaining_tokens: promoRemaining,
      remaining_tokens: monthlyRemaining + promoRemaining,
      period_start: periodStart,
    },
  });
});
