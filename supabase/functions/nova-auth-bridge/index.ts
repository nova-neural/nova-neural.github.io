import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const FIREBASE_PROJECT_ID = "nova-ai-b6481";
const REDIRECT_URL = "https://nova-neural.github.io/";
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

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeadersFor(origin), "Content-Type": "application/json" },
  });
}

// Firebase Identity Toolkit validates the signed ID token and returns its verified claims.
async function verifyFirebaseToken(idToken: string, firebaseApiKey: string) {
  const tokenParts = idToken.split(".");
  if (tokenParts.length !== 3) throw new Error("Malformed Firebase ID token.");
  const encodedPayload = tokenParts[1].replace(/-/g, "+").replace(/_/g, "/");
  const paddedPayload = encodedPayload.padEnd(Math.ceil(encodedPayload.length / 4) * 4, "=");
  const claims = JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(paddedPayload), (char) => char.charCodeAt(0))),
  );
  if (
    claims?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    claims?.aud !== FIREBASE_PROJECT_ID ||
    typeof claims?.sub !== "string" ||
    !claims.sub
  ) {
    throw new Error("Firebase token belongs to a different project or has invalid claims.");
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const reason = details?.error?.message || `HTTP ${response.status}`;
    console.error("[MAVYREN] Firebase accounts:lookup failed:", reason);
    throw new Error(`Firebase account lookup failed: ${reason}`);
  }
  const payload = await response.json();
  const user = payload?.users?.[0];
  if (!user || user.disabled) return null;
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!user.localId || user.localId !== claims.sub || !email || !email.includes("@")) return null;
  const providers = Array.isArray(user.providerUserInfo) ? user.providerUserInfo : [];
  return {
    uid: String(user.localId),
    email,
    displayName: typeof user.displayName === "string" ? user.displayName.slice(0, 120) : null,
    provider: String(providers[0]?.providerId || "password"),
    emailVerified: user.emailVerified === true,
  };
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

  const idToken = (req.headers.get("Authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!idToken) return respond({ error: "Firebase authentication required." }, 401);

  const requestBody = await req.json().catch(() => ({}));
  const firebaseApiKey = typeof requestBody?.firebaseApiKey === "string"
    ? requestBody.firebaseApiKey.trim()
    : "";
  if (!/^AIza[A-Za-z0-9_-]{30,}$/.test(firebaseApiKey)) {
    return respond({ error: "Firebase client configuration is missing. Refresh the page and try again." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("MAVYREN auth bridge is missing Supabase server credentials.");
    return respond({ error: "Сервер авторизации временно недоступен." }, 500);
  }

  let firebaseUser;
  try {
    firebaseUser = await verifyFirebaseToken(idToken, firebaseApiKey);
  } catch (error) {
    console.error("Firebase token verification failed:", error);
    return respond({ error: "Не удалось проверить Firebase-сессию. Попробуй ещё раз." }, 502);
  }
  if (!firebaseUser) return respond({ error: "Firebase-сессия недействительна или аккаунт отключён. Войди снова." }, 401);
  if (!firebaseUser.emailVerified) {
    return respond({ error: "Подтверди email по ссылке из письма, прежде чем входить в MAVYREN AI." }, 403);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    let linkedFirebaseUser = null;
    let emailMatchedUser = null;
    for (let page = 1; page <= 100; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const users = data?.users || [];
      linkedFirebaseUser = users.find(
        (candidate) => candidate.user_metadata?.firebase_uid === firebaseUser.uid,
      ) || linkedFirebaseUser;
      if (!emailMatchedUser) {
        emailMatchedUser = users.find(
          (candidate) => candidate.email?.trim().toLowerCase() === firebaseUser.email,
        ) || null;
      }
      if (linkedFirebaseUser || users.length < 1000) break;
    }

    let matchingUser = linkedFirebaseUser;
    if (!matchingUser && emailMatchedUser) {
      if (!firebaseUser.emailVerified) {
        return respond({
          error: "Аккаунт с таким email уже существует. Для безопасного объединения сначала войди через Google или подтверди адрес в Firebase.",
        }, 409);
      }
      matchingUser = emailMatchedUser;
    }

    if (matchingUser) {
      const metadata = {
        ...(matchingUser.user_metadata || {}),
        firebase_uid: firebaseUser.uid,
        firebase_provider: firebaseUser.provider,
        firebase_email_verified: firebaseUser.emailVerified,
      };
      const update = {
        user_metadata: metadata,
        ...(firebaseUser.emailVerified ? { email_confirm: true } : {}),
      };
      const { error } = await admin.auth.admin.updateUserById(matchingUser.id, update);
      if (error) throw error;
    } else {
      const randomPassword = crypto.randomUUID(); // 36 characters; Supabase Auth password limit is 72.
      const { data, error } = await admin.auth.admin.createUser({
        email: firebaseUser.email,
        password: randomPassword,
        email_confirm: true,
        user_metadata: {
          firebase_uid: firebaseUser.uid,
          firebase_provider: firebaseUser.provider,
          firebase_email_verified: firebaseUser.emailVerified,
          display_name: firebaseUser.displayName,
        },
      });
      if (error) throw error;
      matchingUser = data.user;
    }

    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: firebaseUser.email,
      options: { redirectTo: REDIRECT_URL },
    });
    if (linkError) throw linkError;
    const tokenHash = linkData?.properties?.hashed_token;
    if (typeof tokenHash !== "string" || !tokenHash) throw new Error("Missing magic-link token hash.");

    return respond({
      success: true,
      token_hash: tokenHash,
      user_id: matchingUser.id,
      email: firebaseUser.email,
      firebase_project: FIREBASE_PROJECT_ID,
    });
  } catch (error) {
    console.error("MAVYREN Firebase-to-backend account bridge failed:", error);
    return respond({ error: "Не удалось связать Firebase-аккаунт с сервером MAVYREN AI." }, 500);
  }
});
