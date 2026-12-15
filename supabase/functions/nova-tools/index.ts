import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MONTHLY_LIMIT = 100000;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
async function settleUsage(admin: ReturnType<typeof createClient>, userId: string, reservation: any, actualTokens: number) {
  const { data, error } = await admin.rpc("nova_usage_settle", {
    p_user_id: userId,
    p_period_start: reservation.period_start,
    p_monthly_reserved_tokens: Number(reservation.monthly_reserved_tokens) || 0,
    p_promo_reserved_tokens: Number(reservation.promo_reserved_tokens) || 0,
    p_actual_tokens: actualTokens,
  });
  if (error) console.error("MAVYREN tools usage settlement failed:", error.message);
  return data || null;
}
async function recordAdminEvent(
  admin: ReturnType<typeof createClient>,
  userId: string,
  feature: string,
  model: string | null,
  success: boolean,
  statusCode: number,
  durationMs: number,
  errorCode: string | null = null,
) {
  try {
    const { error } = await admin.from("nova_admin_events").insert({
      actor_user_id: userId,
      feature,
      model,
      success,
      status_code: statusCode,
      duration_ms: Math.max(0, Math.round(durationMs)),
      error_code: errorCode,
    });
    if (error) console.error("MAVYREN admin event write failed:", error.message);
  } catch (error) {
    console.error("MAVYREN admin event write failed:", error);
  }
}

function estimateUsage(payload: any, fallback: number) {
  const usage = payload?.usage;
  const total = Number(usage?.total_tokens ?? usage?.totalTokens);
  return Number.isFinite(total) && total >= 0 ? Math.ceil(total) : fallback;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return json({ error: "Войди в MAVYREN AI." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apiKey = Deno.env.get("APINEX_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !apiKey) {
    console.error("MAVYREN tools secrets are incomplete.");
    return json({ error: "Сервер MAVYREN AI не настроен." }, 500);
  }

  const auth = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Сессия недействительна. Войди снова." }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Некорректный JSON." }, 400); }

  const action = body?.action;
  let reserveTokens = 0;
  let endpoint = "";
  let upstreamBody: Record<string, unknown> = {};
  if (action === "research") {
    const input = typeof body.input === "string" ? body.input.trim() : "";
    const effort = body.research_effort;
    if (!input || input.length > 40000) return json({ error: "Вопрос должен содержать от 1 до 40 000 символов." }, 400);
    if (!["lite", "standard", "deep"].includes(effort)) return json({ error: "Недопустимый уровень исследования." }, 400);
    reserveTokens = Math.min(30000, input.length + (effort === "deep" ? 12000 : effort === "standard" ? 8000 : 4000));
    endpoint = "https://api.apinex.bond/v1/tools/web/research";
    upstreamBody = { input, research_effort: effort };
  } else if (action === "image") {
    const model = typeof body.model === "string" ? body.model.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const size = body.size;
    if (!model || model.length > 160 || !/^[A-Za-z0-9._:/-]+$/.test(model)) return json({ error: "Укажи точный ID image-модели APInex." }, 400);
    if (!prompt || prompt.length > 12000) return json({ error: "Промпт должен содержать от 1 до 12 000 символов." }, 400);
    if (!["1024x1024", "1536x1024", "1024x1536"].includes(size)) return json({ error: "Недопустимый размер изображения." }, 400);
    reserveTokens = 8000;
    endpoint = "https://api.apinex.bond/v1/images/generations";
    upstreamBody = { model, prompt, n: 1, size };
  } else {
    return json({ error: "Неизвестное действие." }, 400);
  }

  const { data: reservation, error: reserveError } = await admin.rpc("nova_usage_reserve", {
    p_user_id: authData.user.id,
    p_reserved_tokens: reserveTokens,
  });
  if (reserveError || !reservation) {
    console.error("MAVYREN tools quota reservation failed:", reserveError?.message);
    return json({ error: "Не удалось проверить месячный лимит. Попробуй позже." }, 500);
  }
  if (!reservation.allowed) return json({
    error: "Месячный лимит MAVYREN AI исчерпан. Баланс обновится в начале следующего месяца.",
    quota: reservation,
  }, 429);

  const requestStartedAt = Date.now();
  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(action === "research" ? 125000 : 120000),
    });
  } catch (error) {
    await settleUsage(admin, authData.user.id, reservation, 0);
    await recordAdminEvent(admin, authData.user.id, action, action === "image" ? String(body.model || "") : null, false, 502, Date.now() - requestStartedAt, "network_error");
    console.error("APInex tools transport failed:", error);
    return json({ error: "Не удалось связаться с APInex. Попробуй позже." }, 502);
  }

  let payload: any;
  try { payload = await upstream.json(); } catch {
    await settleUsage(admin, authData.user.id, reservation, 0);
    await recordAdminEvent(admin, authData.user.id, action, action === "image" ? String(body.model || "") : null, false, 502, Date.now() - requestStartedAt, "invalid_provider_response");
    return json({ error: "APInex вернул некорректный ответ." }, 502);
  }
  if (!upstream.ok) {
    await settleUsage(admin, authData.user.id, reservation, 0);
    await recordAdminEvent(admin, authData.user.id, action, action === "image" ? String(body.model || "") : null, false, upstream.status, Date.now() - requestStartedAt, "provider_error");
    console.error("APInex tool request failed:", action, upstream.status);
    return json({
      error: upstream.status === 429 ? "Лимит APInex исчерпан. Попробуй позже." :
        action === "image" ? "APInex не принял модель или параметры генерации. Проверь доступность image-модели." :
        "APInex не смог выполнить исследование.",
    }, upstream.status === 429 ? 429 : 502);
  }

  if (action === "research") {
    const mime = (upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
    const output = payload?.output;
    if (mime !== "application/json" || typeof output?.content !== "string" || !Array.isArray(output?.sources)) {
      await settleUsage(admin, authData.user.id, reservation, 0);
      return json({ error: "Ответ исследования не содержит текста и списка источников." }, 502);
    }
    const sources = output.sources.filter((source: any) => {
      if (!source || typeof source.url !== "string") return false;
      try {
        const url = new URL(source.url);
        return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
      } catch { return false; }
    }).slice(0, 40);
    if (!sources.length) {
      await settleUsage(admin, authData.user.id, reservation, 0);
      return json({ error: "Исследование не вернуло проверяемых ссылок на источники." }, 502);
    }
    const actual = Math.min(reserveTokens, estimateUsage(payload, reserveTokens));
    const quota = await settleUsage(admin, authData.user.id, reservation, actual);
    await recordAdminEvent(admin, authData.user.id, "research", null, true, 200, Date.now() - requestStartedAt);
    return json({ content: output.content, sources, usage: payload.usage || null, nova_quota: quota });
  }

  const encoded = payload?.data?.[0]?.b64_json;
  if (typeof encoded !== "string" || encoded.length > 14_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    await settleUsage(admin, authData.user.id, reservation, 0);
    return json({ error: "Ответ не содержит допустимого изображения Base64." }, 502);
  }
  const format = ["png", "jpeg", "webp"].includes(payload.output_format) ? payload.output_format : "png";
  const quota = await settleUsage(admin, authData.user.id, reservation, estimateUsage(payload, reserveTokens));
  await recordAdminEvent(admin, authData.user.id, "image", String(body.model || ""), true, 200, Date.now() - requestStartedAt);
  return json({ image: encoded, format, usage: payload.usage || null, nova_quota: quota });
});
