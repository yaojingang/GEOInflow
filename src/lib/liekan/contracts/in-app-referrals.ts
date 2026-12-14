// AI assistant apps open cited links in their own in-app browser, which usually sends
// no Referer and no UTM. The User-Agent still carries an app token, so these entries can
// be attributed to the platform instead of falling into direct traffic.
// Tokens are kept narrow on purpose: a bare "kimi" would also match phone models.
const inAppTokens: ReadonlyArray<{ pattern: RegExp; host: string }> = [
  // Doubao: Android "AppName/doubao", HarmonyOS "AppName/nova_ai", iOS "doubao_13.5.0", shared app id
  { pattern: /appname\/(doubao|nova_ai)\b|\bdoubao_\d|\baid\/482431\b/i, host: 'doubao.com' },
  // Tencent Yuanbao: "YuanBao/2.x"
  { pattern: /\byuanbao\/\d/i, host: 'yuanbao.tencent.com' },
  // Qwen (Tongyi) app: "AliApp(TONGYI/x.y)"
  { pattern: /aliapp\(tongyi\//i, host: 'qianwen.com' },
  // Kimi app: "Kimi/3.0.5", "MobileKimi/3.0.8"
  { pattern: /\b(mobile)?kimi\/\d/i, host: 'kimi.com' },
  // Gemini iOS app: "GeminiiOS/x.y"
  { pattern: /\bgeminiios\b/i, host: 'gemini.google.com' },
  // DeepSeek desktop app
  { pattern: /\bdsh-desktop\b/i, host: 'chat.deepseek.com' },
];

/** Returns the AI referral host implied by an in-app browser User-Agent, if any. */
export function inAppReferralHost(userAgent?: string | null): string | undefined {
  if (!userAgent) return undefined;
  return inAppTokens.find(({ pattern }) => pattern.test(userAgent))?.host;
}
