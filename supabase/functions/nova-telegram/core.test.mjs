import test from "node:test";
import assert from "node:assert/strict";
import {
  LINK_CODE_ALPHABET, generateLinkCode, normalizeLinkCode,
  normalizePromoCode, parseTelegramCommand, formatTokenAmount,
} from "./core.mjs";

test("link code generation uses the safe alphabet and fixed length", () => {
  const code = generateLinkCode(new Uint8Array(10).fill(7));
  assert.equal(code.length, 10);
  assert.ok([...code].every((char) => LINK_CODE_ALPHABET.includes(char)));
});
test("link code generator rejects insufficient randomness", () => {
  assert.throws(() => generateLinkCode(new Uint8Array(9)), TypeError);
});
test("link code normalization rejects malformed codes", () => {
  assert.equal(normalizeLinkCode(" abcd234567 "), "ABCD234567");
  assert.equal(normalizeLinkCode("ABCIO23456"), null);
  assert.equal(normalizeLinkCode("ABC-234567"), null);
});
test("promo code normalization accepts only supported characters", () => {
  assert.equal(normalizePromoCode(" welcome_2026 "), "WELCOME_2026");
  assert.equal(normalizePromoCode("bad code"), null);
  assert.equal(normalizePromoCode("x".repeat(41)), null);
});
test("commands accept Telegram bot usernames and arguments", () => {
  assert.deepEqual(parseTelegramCommand("/promo@NOVAStoreBot new_2026"), {
    command: "promo", args: ["new_2026"], text: "/promo@NOVAStoreBot new_2026",
  });
});
test("keyboard labels map to commands", () => {
  assert.equal(parseTelegramCommand("💳 Баланс").command, "balance");
  assert.equal(parseTelegramCommand("🎟 Активировать промокод").command, "promo_prompt");
  assert.equal(parseTelegramCommand("📄 Условия").command, "terms");
  assert.equal(parseTelegramCommand("🆘 Поддержка").command, "support");
  assert.equal(parseTelegramCommand("🔓 Отвязать").command, "unlink");
});
test("token formatting is safe", () => {
  assert.equal(formatTokenAmount(1234567), "1 234 567");
  assert.equal(formatTokenAmount(-1), "0");
  assert.equal(formatTokenAmount("x"), "0");
});
