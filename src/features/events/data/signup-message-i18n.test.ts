import { describe, expect, it } from 'vitest';
import type { EventFormT } from '../components/event-form/form-i18n';
import { makeEventFormT } from '../components/event-form/form-i18n';
import {
  SIGNUP_MESSAGE_KEYS,
  localizeSignupMessage,
} from './signup-message-i18n';
import { detailCompanionGenderMessage } from './signup-context';
import {
  getEventGenderRestrictionMessage,
  getEventAgeRestrictionMessage,
} from './signup-restrictions';

const spy: EventFormT = (key, params) => (params ? `${key}${JSON.stringify(params)}` : key);
const zh = makeEventFormT({});

describe('SIGNUP_MESSAGE_KEYS 精確對照', () => {
  for (const [msg, key] of Object.entries(SIGNUP_MESSAGE_KEYS)) {
    it(msg, () => {
      expect(localizeSignupMessage(msg, spy)).toBe(key);
      expect(localizeSignupMessage(msg, zh)).toBe(msg);
    });
  }
});

describe('樣板訊息', () => {
  const cases = [
    '限男性報名，請先到個人資料填寫性別',
    '限女性報名，請先到個人資料填寫性別',
    '限男性報名，目前無法報名',
    '限女性報名，目前無法報名',
    '此活動限 18 歲以上報名',
    '所選夥伴不符合此活動的男性限制',
    '所選夥伴不符合此活動的女性限制',
    '小花 不符合此活動的女性限制',
    'Amy Chen 不符合此活動的男性限制',
  ];
  for (const x of cases) {
    it(x, () => {
      expect(localizeSignupMessage(x, zh)).toBe(x);
      expect(localizeSignupMessage(x, spy)).not.toBe(x);
    });
  }
  it('namedPartnerGender 為 key 形式', () => {
    expect(localizeSignupMessage('小花 不符合此活動的女性限制', spy))
      .toBe('detail.signupErr.namedPartnerGender{"name":"小花","label":"detail.signupErr.femaleLimit"}');
  });
});

describe('未知訊息原樣回傳', () => {
  for (const x of ['伺服器忙碌', '', 'constructor', 'toString', 'Registration failed', 'participants 與 companions 不得同時提供']) {
    it(JSON.stringify(x), () => {
      expect(localizeSignupMessage(x, spy)).toBe(x);
    });
  }
});

describe('真實資料層訊息可翻', () => {
  it('性別限制 男/女 × missing_gender/gender_mismatch', () => {
    for (const allowedGender of ['男', '女'] as const) {
      const ev = { genderRestrictionEnabled: true, allowedGender };
      for (const reason of ['missing_gender', 'gender_mismatch']) {
        const msg = getEventGenderRestrictionMessage(ev, reason);
        expect(localizeSignupMessage(msg, spy)).not.toBe(msg);
      }
    }
  });
  it('年齡限制 minAge 18', () => {
    const states = [
      { restricted: true, canSignup: false, requiresLogin: false, reason: 'underage' as const, minAge: 18, age: 10 },
      { restricted: true, canSignup: false, requiresLogin: false, reason: 'birthday-missing' as const, minAge: 18, age: null as number | null },
      { restricted: true, canSignup: false, requiresLogin: false, reason: 'profile-syncing' as const, minAge: 18, age: null as number | null },
    ];
    for (const state of states) {
      const msg = getEventAgeRestrictionMessage({ minAge: 18 }, state);
      expect(localizeSignupMessage(msg, spy)).not.toBe(msg);
    }
  });
  it('detailCompanionGenderMessage（有名字／無名字）', () => {
    const ev = { genderRestrictionEnabled: true, allowedGender: '男' } as never;
    const msg1 = detailCompanionGenderMessage(ev, '小花');
    expect(localizeSignupMessage(msg1, spy)).not.toBe(msg1);
    const msg2 = detailCompanionGenderMessage(ev, '');
    expect(localizeSignupMessage(msg2, spy)).not.toBe(msg2);
  });
});
