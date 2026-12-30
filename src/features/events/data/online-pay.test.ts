import { describe, expect, it } from 'vitest';
import zhTW from '../locales-lazy/zh-TW.json';
import { makeEventFormT } from '../components/event-form/form-i18n';
import { ONLINE_PAY_METHODS, getOnlinePaySummary, onlinePaySummaryWho } from './online-pay';
import type { DetailRegistration } from './detail-model';

const zh = makeEventFormT({});

const self = { _docId: 's', userId: 'u1', participantType: 'self', status: 'confirmed' } as DetailRegistration;
const mate = (id: string, status: string, userId = 'u1') =>
  ({ _docId: id, userId, participantType: 'companion', companionId: id, status }) as DetailRegistration;
const base = { stateKind: 'cancel', fee: 200, provisional: false, uid: 'u1', registrations: [self] };

describe('getOnlinePaySummary：何時出現', () => {
  it('本人正取（主按鈕 cancel）＋收費才出現', () => {
    expect(getOnlinePaySummary(base)).toEqual({ companions: 0, people: 1, total: 200 });
  });
  it('候補、未報名、已結束等其他狀態不出現', () => {
    for (const kind of ['cancelWaitlist', 'signup', 'waitlist', 'ended', 'syncIssue']) {
      expect(getOnlinePaySummary({ ...base, stateKind: kind })).toBeNull();
    }
  });
  it('免費活動不出現', () => {
    expect(getOnlinePaySummary({ ...base, fee: 0 })).toBeNull();
  });
  it('列表快取先畫、未登入不出現', () => {
    expect(getOnlinePaySummary({ ...base, provisional: true })).toBeNull();
    expect(getOnlinePaySummary({ ...base, uid: null })).toBeNull();
  });
});

describe('getOnlinePaySummary：同行者只算正取', () => {
  it('候補、已取消、別人的同行者都不算', () => {
    const regs = [self, mate('a', 'confirmed'), mate('b', 'confirmed'), mate('c', 'waitlisted'),
      mate('d', 'cancelled'), mate('e', 'confirmed', 'u2')];
    const s = getOnlinePaySummary({ ...base, registrations: regs });
    expect(s).toEqual({ companions: 2, people: 3, total: 600 });
    expect(onlinePaySummaryWho(s!, zh)).toBe('本人＋2 位同行者（共 3 位）');
  });
  it('沒有同行者寫「本人（1 位）」', () => {
    expect(onlinePaySummaryWho({ companions: 0, people: 1, total: 200 }, zh)).toBe('本人（1 位）');
  });
});

describe('用字一致（站長 12-02：一律「籌劃中」）', () => {
  it('彈窗用字與建立活動頁字典一致，舊字不再出現', () => {
    const pay = zhTW.form.pay;
    const detailPay = (zhTW as Record<string, any>).detail.pay;
    expect(detailPay.soon).toBe('籌劃中');
    // 測試同步更新（站長 12-30）：標籤改寫「藍新金流」，讀屏與說明窗仍是「籌劃中」。
    expect(pay.provider).toBe('藍新金流');
    for (const text of [pay.toggleLabel, pay.listLabel, pay.itemLabel, pay.info.title, pay.info.p3]) {
      expect(text).toContain(detailPay.soon);
    }
    const all = JSON.stringify(pay);
    expect(all).not.toContain('尚未開放');
    expect(all).not.toContain('規劃中');
  });
  it('彈窗 6 種、信用卡與 Apple Pay 排前面', () => {
    const detailPay = (zhTW as Record<string, any>).detail.pay;
    expect(ONLINE_PAY_METHODS.map((m) => m.key)).toEqual(['card', 'applepay', 'linepay', 'bank', 'crypto', 'thirdparty']);
    expect(ONLINE_PAY_METHODS.map((m) => detailPay.method[m.key])).toEqual(['信用卡', 'Apple Pay', 'LINE Pay', '網銀轉帳', '虛擬幣', '第三方支付']);
  });
});
