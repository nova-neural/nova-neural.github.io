import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://nova-neural.github.io",
  "https://apa768799-coder.github.io",
]);
function corsHeadersFor(origin: string | null = null) {
  const responseOrigin = origin && ALLOWED_ORIGINS.has(origin)
    ? origin
    : "https://nova-neural.github.io";
  return {
    "Access-Control-Allow-Origin": responseOrigin,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const MODELS = [
  "free/glm-5.3-flashx","free/hy4-flash","free/gemini-4-hydrogen","free/mimo-v2.6-pro",
  "free/qwen-3.8-max","free/kimi-k3","free/deepseek-v4.1-flash","free/gemini-3.8-flash",
  "free/glm-5.3-flash","free/deepseek-v4-pro-0813","free/muse-spark-1.3","free/hy4",
  "free/minimax-m3.1-flash","free/gpt-6-luna","free/glm-5.3","free/mimo-v2.6-flash",
  "free/minimax-m3","free/claude-sonnet-4.6","free/claude-opus-4.6","free/gemini-3.1-pro",
  "free/kimi-k2.8","free/drex-v2.0","free/jev-1.13","free/deepseek-v4-flash-0731",
];
function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeadersFor(origin), "Content-Type": "application/json" } });
}
function safeNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
async function runProviderModelTest(id: string, apiKey: string) {
  const started = Date.now();
  try {
    const response = await fetch("https://api.apinex.bond/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: id,
        messages: [{ role: "user", content: "Reply with OK only." }],
        temperature: 0,
        max_tokens: 16,
        stream: false,
      }),
      signal: AbortSignal.timeout(18000),
    });
    const payload = await response.json().catch(() => null);
    const content = payload?.choices?.[0]?.message?.content;
    const success = response.ok && typeof content === "string" && content.trim().length > 0;
    const message = String(payload?.error?.message || payload?.error || payload?.message || "").slice(0, 500);
    let errorCode: string | null = null;
    let removable = false;
    if (!success) {
      if ([400, 404, 422].includes(response.status) && /model|not found|unsupported|invalid|does not exist/i.test(message)) {
        errorCode = "model_unavailable";
        removable = true;
      } else if (response.status === 403 && /model|access|permission|available|disabled/i.test(message)) {
        errorCode = "model_forbidden";
        removable = true;
      } else if (response.status === 401) errorCode = "provider_auth_error";
      else if (response.status === 402) errorCode = "provider_balance";
      else if (response.status === 429) errorCode = "rate_limited";
      else if (response.status >= 500) errorCode = "provider_server_error";
      else if (response.ok) errorCode = "invalid_provider_response";
      else errorCode = "provider_error";
    }
    return {
      id,
      success,
      status_code: response.status,
      duration_ms: Date.now() - started,
      error_code: errorCode,
      removable,
    };
  } catch (error) {
    return {
      id,
      success: false,
      status_code: 0,
      duration_ms: Date.now() - started,
      error_code: error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "network_error",
      removable: false,
    };
  }
}

async function testAllModels(admin: ReturnType<typeof createClient>, actorUserId: string) {
  const apiKey = Deno.env.get("APINEX_API_KEY");
  if (!apiKey) throw new Error("На сервере не настроен ключ провайдера моделей.");
  const queue = [...MODELS];
  const results: any[] = [];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      if (!id) break;
      results.push(await runProviderModelTest(id, apiKey));
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  const workingCount = results.filter((item) => item.success).length;
  // A shared provider outage/auth/balance issue must never cause every model to be removed.
  const globalFailure = workingCount === 0;
  for (const item of results) {
    const { error } = await admin.from("nova_admin_events").insert({
      actor_user_id: actorUserId,
      feature: "model_check",
      model: item.id,
      success: item.success,
      status_code: item.status_code,
      duration_ms: item.duration_ms,
      error_code: item.error_code,
    });
    if (error) console.error("MAVYREN model test event write failed:", error.message);
  }
  const removalCandidates = globalFailure ? [] : results.filter((item) => item.removable).map((item) => item.id);
  return {
    tested: results.length,
    working: workingCount,
    failed: results.length - workingCount,
    global_failure: globalFailure,
    removal_candidates: removalCandidates,
    results: results.sort((a, b) => MODELS.indexOf(a.id) - MODELS.indexOf(b.id)),
  };
}

async function loadUsers(admin: ReturnType<typeof createClient>) {
  const users: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}
async function dashboard(admin: ReturnType<typeof createClient>, actorRole: string) {
  const now = Date.now();
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const monthAgo = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [users, usageRes, promosRes, redemptionsRes, eventsRes, promptsRes, rolesRes] = await Promise.all([
    loadUsers(admin),
    admin.from("nova_token_usage").select("user_id,period_start,used_tokens,reserved_tokens,promo_tokens,reserved_promo_tokens,updated_at").order("updated_at", { ascending: false }).limit(2000),
    admin.from("nova_promo_codes").select("code,bonus_tokens,max_redemptions,redeemed_count,is_active,created_at").order("created_at", { ascending: false }).limit(200),
    admin.from("nova_promo_redemptions").select("id,user_id,code,bonus_tokens,redeemed_at").order("redeemed_at", { ascending: false }).limit(30),
    admin.from("nova_admin_events").select("feature,model,success,status_code,duration_ms,error_code,created_at").gte("created_at", dayAgo).order("created_at", { ascending: false }).limit(1000),
    admin.from("nova_admin_events").select("actor_user_id,model,prompt_text,response_text,success,status_code,created_at").eq("feature", "chat").not("prompt_text", "is", null).gte("created_at", monthAgo).order("created_at", { ascending: false }).limit(500),
    admin.from("nova_admin_users").select("user_id,role,note,created_at").order("created_at", { ascending: true }),
  ]);
  for (const result of [usageRes, promosRes, redemptionsRes, eventsRes, promptsRes, rolesRes]) {
    if (result.error) throw result.error;
  }
  const usage = usageRes.data || [];
  const emailByUserId = new Map(users.map((user: any) => [user.id, user.email || "—"]));
  const prompts = (promptsRes.data || []).map((row: any) => ({
    user_id: row.actor_user_id,
    email: emailByUserId.get(row.actor_user_id) || "Аккаунт не найден",
    model: row.model,
    prompt_text: row.prompt_text,
    response_text: row.response_text,
    success: row.success,
    status_code: row.status_code,
    created_at: row.created_at,
  }));
  const usageByUser = new Map(usage.map((row: any) => [row.user_id, row]));
  const userRows = users
    .map((user: any) => {
      const row: any = usageByUser.get(user.id) || {};
      const lastSignIn = user.last_sign_in_at || null;
      return {
        id: user.id,
        email: user.email || "—",
        created_at: user.created_at || null,
        last_sign_in_at: lastSignIn,
        is_banned: Boolean(user.banned_until && new Date(user.banned_until).getTime() > now),
        used_tokens: safeNumber(row.used_tokens),
        reserved_tokens: safeNumber(row.reserved_tokens),
        promo_tokens: safeNumber(row.promo_tokens),
        reserved_promo_tokens: safeNumber(row.reserved_promo_tokens),
        period_start: row.period_start || null,
      };
    })
    .sort((a: any, b: any) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const totalUsed = usage.reduce((sum: number, row: any) => sum + safeNumber(row.used_tokens), 0);
  const allRecentEvents = eventsRes.data || [];
  const modelHealth = new Map<string, any>();
  for (const event of allRecentEvents) {
    if (event.feature === "model_check" && event.model && !modelHealth.has(event.model)) modelHealth.set(event.model, event);
  }
  const recentEvents = allRecentEvents.filter((event: any) => event.feature !== "model_check");
  const failedEvents = recentEvents.filter((event: any) => !event.success);
  const successfulEvents = recentEvents.filter((event: any) => event.success);
  const durations = recentEvents.map((event: any) => safeNumber(event.duration_ms)).filter((value: number) => value > 0);
  const modelStats = new Map<string, { requests: number; errors: number; avg_ms: number }>();
  for (const event of recentEvents) {
    if (!event.model) continue;
    const row = modelStats.get(event.model) || { requests: 0, errors: 0, avg_ms: 0 };
    row.requests++;
    if (!event.success) row.errors++;
    row.avg_ms += safeNumber(event.duration_ms);
    modelStats.set(event.model, row);
  }
  const modelRows = MODELS.map((id) => {
    const row = modelStats.get(id);
    const health = modelHealth.get(id);
    const status = health
      ? health.success ? "responding"
        : ["model_unavailable", "model_forbidden"].includes(health.error_code) ? "unavailable"
        : "check_failed"
      : !row ? "not_tested" : row.errors === row.requests ? "errors" : "responding";
    return {
      id,
      configured: true,
      checked: Boolean(health || row),
      requests_24h: row?.requests || 0,
      errors_24h: row?.errors || 0,
      avg_ms_24h: health ? safeNumber(health.duration_ms) : row?.requests ? Math.round((row.avg_ms || 0) / row.requests) : null,
      status,
      status_code: health?.status_code || null,
      error_code: health?.error_code || null,
      remove_suggested: Boolean(health && ["model_unavailable", "model_forbidden"].includes(health.error_code)),
      last_checked_at: health?.created_at || null,
    };
  });
  const activeUsers = userRows.filter((user: any) => user.last_sign_in_at && new Date(user.last_sign_in_at).getTime() >= now - 30 * 24 * 60 * 60 * 1000).length;
  const admins = (rolesRes.data || []).map((row: any) => ({ user_id: row.user_id, role: row.role, email: emailByUserId.get(row.user_id) || "Аккаунт не найден", created_at: row.created_at }));
  const fullDashboard = {
    role: actorRole,
    generated_at: new Date(now).toISOString(),
    stats: {
      users_total: userRows.length,
      users_active_30d: activeUsers,
      used_tokens_total: totalUsed,
      users_with_usage: usage.length,
      requests_24h: recentEvents.length,
      errors_24h: failedEvents.length,
      successful_24h: successfulEvents.length,
      avg_response_ms_24h: durations.length ? Math.round(durations.reduce((a: number, b: number) => a + b, 0) / durations.length) : null,
      promos_total: (promosRes.data || []).length,
    },
    users: userRows.slice(0, 500),
    promos: promosRes.data || [],
    redemptions: redemptionsRes.data || [],
    prompts,
    models: modelRows,
    errors: failedEvents.slice(0, 40),
    admins,
  };
  if (actorRole === "junior") {
    return {
      role: "junior", generated_at: fullDashboard.generated_at,
      stats: { users_total: userRows.length },
      users: userRows.slice(0, 500).map((user: any) => ({ id: user.id, email: user.email, created_at: user.created_at, last_sign_in_at: user.last_sign_in_at, is_banned: user.is_banned })),
      prompts, models: [], promos: [], redemptions: [], errors: [], admins: [],
    };
  }
  return fullDashboard;
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const respond = (data: unknown, status = 200) => json(data, status, origin);
  if (req.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response("Forbidden", { status: 403 });
    return new Response("ok", { headers: corsHeadersFor(origin) });
  }
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return respond({ error: "Origin not allowed" }, 403);
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return respond({ error: "Войди в MAVYREN AI." }, 401);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return respond({ error: "Сервер панели не настроен." }, 500);
  const auth = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) return respond({ error: "Сессия истекла. Войди снова." }, 401);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: adminRow, error: roleError } = await admin.from("nova_admin_users").select("user_id,role").eq("user_id", authData.user.id).maybeSingle();
  if (roleError) {
    console.error("MAVYREN admin role lookup failed:", roleError.message);
    return respond({ error: "Не удалось проверить права администратора." }, 500);
  }
  if (!adminRow || !["owner", "senior", "junior"].includes(adminRow.role)) return respond({ error: "Доступ запрещён: у аккаунта нет прав администратора." }, 403);
  const actorRole = adminRow.role;
  let body: any;
  try { body = await req.json(); } catch { return respond({ error: "Некорректный JSON." }, 400); }
  const action = body?.action || "overview";
  try {
    if (action === "overview") return respond({ success: true, dashboard: await dashboard(admin, actorRole) });
    if (action === "set_role") {
      if (actorRole !== "owner") return respond({ error: "Только главный администратор может выдавать роли." }, 403);
      const targetUserId = typeof body.user_id === "string" ? body.user_id : "";
      const targetRole = body.role;
      const ownerId = "4cfe34e9-c7dd-49d6-b961-d856081bc9da";
      if (!targetUserId || !/^[0-9a-f-]{36}$/i.test(targetUserId)) return respond({ error: "Выбери пользователя." }, 400);
      if (targetUserId === ownerId) return respond({ error: "Роль главного администратора защищена." }, 400);
      if (targetRole === "junior" || targetRole === "senior") {
        const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetUserId);
        if (targetError || !target?.user) return respond({ error: "Пользователь не найден." }, 404);
        const roleNote = targetRole === "senior"
          ? "Старший администратор: почти все функции панели, месячная квота 1 000 000 токенов"
          : "Младший администратор: просмотр пользователей и истории запросов";
        const { error } = await admin.from("nova_admin_users").upsert({ user_id: targetUserId, role: targetRole, note: roleNote }, { onConflict: "user_id" });
        if (error) throw error;
        const trustedAppRole = targetRole === "junior" ? "support" : "admin";
        const { error: metadataError } = await admin.auth.admin.updateUserById(targetUserId, {
          app_metadata: { ...(target.user.app_metadata || {}), role: trustedAppRole },
        });
        if (metadataError) throw metadataError;
        return respond({ success: true, role: targetRole });
      }
      if (targetRole === "none") {
        const { data: existing, error: existingError } = await admin.from("nova_admin_users").select("role").eq("user_id", targetUserId).maybeSingle();
        if (existingError) throw existingError;
        if (existing?.role === "owner") return respond({ error: "Нельзя снять или изменить роль владельца." }, 403);
        const { error } = await admin.from("nova_admin_users").delete().eq("user_id", targetUserId).in("role", ["junior", "senior"]);
        if (error) throw error;
        const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetUserId);
        if (targetError || !target?.user) throw targetError || new Error("Пользователь не найден.");
        const appMetadata = { ...(target.user.app_metadata || {}) };
        delete appMetadata.role;
        const { error: metadataError } = await admin.auth.admin.updateUserById(targetUserId, { app_metadata: appMetadata });
        if (metadataError) throw metadataError;
        return respond({ success: true, role: "none" });
      }
      return respond({ error: "Можно выдать младшего или старшего администратора либо снять роль." }, 400);
    }
    if (!["owner", "senior"].includes(actorRole)) return respond({ error: "Это действие доступно старшему администратору и владельцу." }, 403);
    if (action === "test_models") return respond({ success: true, test: await testAllModels(admin, authData.user.id) });
    if (action === "create_promo") {
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      const bonus = Number(body.bonus_tokens);
      const maximum = Number(body.max_redemptions);
      if (!/^[A-Z0-9_-]{4,32}$/.test(code)) return respond({ error: "Код: 4–32 символа, только A–Z, цифры, дефис и подчёркивание." }, 400);
      const maximumBonus = actorRole === "senior" ? 1000000 : 1000000000;
      if (!Number.isSafeInteger(bonus) || bonus < 1 || bonus > maximumBonus) {
        return respond({ error: actorRole === "senior"
          ? "Старший администратор может создавать промокоды с бонусом от 1 до 1 000 000 токенов."
          : "Бонус должен быть от 1 до 1 000 000 000 токенов." }, 400);
      }
      if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 1000000) return respond({ error: "Лимит активаций должен быть от 1 до 1 000 000." }, 400);
      const { data, error } = await admin.from("nova_promo_codes").insert({ code, bonus_tokens: bonus, max_redemptions: maximum, redeemed_count: 0, is_active: true }).select("code,bonus_tokens,max_redemptions,redeemed_count,is_active,created_at").single();
      if (error) return respond({ error: error.code === "23505" ? "Такой промокод уже существует." : "Не удалось создать промокод." }, error.code === "23505" ? 409 : 500);
      return respond({ success: true, promo: data });
    }
    if (action === "toggle_promo") {
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      const isActive = body.is_active === true;
      if (!code) return respond({ error: "Не указан промокод." }, 400);
      const { data, error } = await admin.from("nova_promo_codes").update({ is_active: isActive }).eq("code", code).select("code,bonus_tokens,max_redemptions,redeemed_count,is_active,created_at").maybeSingle();
      if (error) throw error;
      if (!data) return respond({ error: "Промокод не найден." }, 404);
      return respond({ success: true, promo: data });
    }
    return respond({ error: "Неизвестное действие панели." }, 400);
  } catch (error) {
    console.error("MAVYREN admin action failed:", error);
    return respond({ error: "Не удалось выполнить действие панели." }, 500);
  }
});
