import { describe, expect, test } from 'vitest';
import { inAppReferralHost } from './in-app-referrals';
import { getAiReferralRules } from './sources';

const android = 'Mozilla/5.0 (Linux; Android 14; V2309A Build/UP1A.231005.007; wv)';

describe('inAppReferralHost', () => {
  test.each([
    [
      `${android} AppleWebKit/537.36 Chrome/116.0 Mobile Safari/537.36 AppName/doubao aid/482431`,
      'doubao.com',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 doubao_13.5.0',
      'doubao.com',
    ],
    ['Mozilla/5.0 (Phone; OpenHarmony 5.0) ArkWeb/4.1.6.1 Mobile AppName/nova_ai', 'doubao.com'],
    [
      `${android} AppleWebKit/537.36 Chrome/122.0 Mobile Safari/537.36 YuanBao/2.36.0`,
      'yuanbao.tencent.com',
    ],
    [
      `${android} AppleWebKit/537.36 Chrome/118.0 Mobile Safari/537.36 AliApp(TONGYI/4.2.0)`,
      'qianwen.com',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MobileKimi/3.0.8',
      'kimi.com',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 GeminiiOS/1.2025',
      'gemini.google.com',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 dsh-desktop/1.0',
      'chat.deepseek.com',
    ],
  ])('maps %s', (userAgent, host) => {
    expect(inAppReferralHost(userAgent)).toBe(host);
  });

  test('ignores ordinary browsers and look-alike phone models', () => {
    expect(inAppReferralHost(undefined)).toBeUndefined();
    expect(
      inAppReferralHost('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36'),
    ).toBeUndefined();
    expect(
      inAppReferralHost(
        `${android.replace('V2309A', 'kimi M2Pro')} Chrome/116.0 Mobile Safari/537.36`,
      ),
    ).toBeUndefined();
  });

  test('every mapped host is an enabled AI referral rule', () => {
    const hosts = new Set(getAiReferralRules().map(rule => rule.host));
    for (const host of [
      'doubao.com',
      'yuanbao.tencent.com',
      'qianwen.com',
      'kimi.com',
      'gemini.google.com',
      'chat.deepseek.com',
    ])
      expect(hosts.has(host)).toBe(true);
  });
});
