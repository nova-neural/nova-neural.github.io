export const LINK_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateLinkCode(randomBytes) {
  if (!randomBytes || randomBytes.length < 10) throw new TypeError("Ten or more random bytes are required.");
  let code = "";
  for (let i = 0; i < 10; i += 1) code += LINK_CODE_ALPHABET[randomBytes[i] % LINK_CODE_ALPHABET.length];
  return code;
}

export function normalizeLinkCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/.test(code) ? code : null;
}

export function normalizePromoCode(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z0-9_-]{1,40}$/.test(code) ? code : null;
}

export function parseTelegramCommand(text) {
  const clean = typeof text === "string" ? text.trim().slice(0, 512) : "";
  if (!clean) return { command: "", args: [], text: "" };
  const match = clean.match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (match) return {
    command: match[1].toLowerCase(),
    args: (match[2] || "").trim().split(/\s+/).filter(Boolean),
    text: clean,
  };
  const buttons = new Map([
    ["💳 баланс", "balance"], ["баланс", "balance"],
    ["🎟 активировать промокод", "promo_prompt"], ["промокод", "promo_prompt"],
    ["🛍 тарифы", "store"], ["тарифы", "store"],
    ["🔗 инструкция", "link_help"], ["привязать аккаунт", "link_help"],
    ["📄 условия", "terms"], ["условия", "terms"],
    ["🆘 поддержка", "support"], ["поддержка", "support"],
    ["ℹ️ помощь", "help"], ["помощь", "help"],
    ["🔓 отвязать", "unlink"], ["отвязать telegram", "unlink"],
  ]);
  return { command: buttons.get(clean.toLowerCase()) || "text", args: [], text: clean };
}

export function formatTokenAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return "0";
  return new Intl.NumberFormat("ru-RU").format(Math.floor(amount));
}
