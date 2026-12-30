import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccountLocalState } from '@/data/auth';
import { createDefaultFormState, type EventFormState } from './event-form-model';
import { applyFormPatch, startCreateForm } from './event-form-autofill';
import { readLastEventSport, writeLastEventSport } from './last-event-sport';
import { applyLastEvent, readLastEventForm, writeLastEventForm } from './last-event-form';

const KEY = 'toosterx:auth:last-event:';
const saved = (patch: Partial<EventFormState> = {}): EventFormState => ({
  ...createDefaultFormState(),
  title: '不該帶入的名稱', location: '台北市大安運動中心', region: '北部', cities: ['台北市'],
  dateVal: '2026-12-31', startTime: '19:00', endTime: '20:30', max: '14', feeEnabled: true, fee: '150',
  sportTag: 'football', privateEvent: true, ...patch,
});
const fresh = () => startCreateForm(createDefaultFormState(), {});
const ALL = { canUseAddons: true, keepSport: false };

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('沿用上次：本機紀錄', () => {
  it('依帳號分開；沒紀錄、未登入、別人的都讀不到；只存要帶的欄位', () => {
    writeLastEventForm('u1', saved());
    expect(readLastEventForm('u1')).toEqual({
      location: '台北市大安運動中心', region: '北部', cities: ['台北市'], startTime: '19:00', endTime: '20:30',
      max: '14', feeEnabled: true, fee: '150', sportTag: 'football',
    });
    expect(readLastEventForm('u2')).toBeNull();
    expect(readLastEventForm('')).toBeNull();
    localStorage.setItem(KEY + 'u2', localStorage.getItem(KEY + 'u1')!);
    expect(readLastEventForm('u2')).toBeNull();
    const raw = localStorage.getItem(KEY + 'u1')!;
    for (const word of ['不該帶入的名稱', '2026-12-31', 'privateEvent']) expect(raw).not.toContain(word);
    writeLastEventForm('', saved());
    expect(localStorage.length).toBe(2);
  });

  it('登出或清除帳號資料時一併清掉', () => {
    writeLastEventForm('u1', saved());
    writeLastEventSport('u1', 'football');
    expect(readLastEventSport('u1')).toBe('football');
    clearAccountLocalState();
    expect(readLastEventForm('u1')).toBeNull();
    expect(readLastEventSport('u1')).toBe('');
    expect(localStorage.length).toBe(0);
  });

  it('內容壞掉或不完整就當沒有；無痕寫不進去不丟錯', () => {
    for (const bad of ['{', 'null', '[]', '1', JSON.stringify({ uid: 'u1', location: '', startTime: '19:00', endTime: '21:00' }), JSON.stringify({ uid: 'u1', location: 'x', startTime: '99:00', endTime: '21:00' })]) {
      localStorage.setItem(KEY + 'u1', bad);
      expect(readLastEventForm('u1'), bad).toBeNull();
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(() => writeLastEventForm('u1', saved())).not.toThrow();
  });
});

describe('沿用上次：帶進表單', () => {
  const last = (patch: Partial<EventFormState> = {}) => {
    writeLastEventForm('u1', saved(patch));
    return readLastEventForm('u1')!;
  };

  it('帶地點、地區、時間、名額、費用、運動；日期、私密不帶，名稱依新日期自動產生', () => {
    let state = applyLastEvent(fresh(), last(), ALL);
    expect(state).toMatchObject({
      location: '台北市大安運動中心', region: '北部', cities: ['台北市'], startTime: '19:00', endTime: '20:30',
      max: '14', feeEnabled: true, fee: '150', sportTag: 'football', dateVal: '', privateEvent: false,
    });
    state = applyFormPatch(state, { dateVal: '2027-01-02' });
    expect(state.title).toBe('週六 大安運動中心 足球');
    // 結束時間視為手動：改開始時間不再動。
    expect(applyFormPatch(state, { startTime: '18:00' }).endTime).toBe('20:30');
    // 地區與判斷相同：改地點仍會跟著換。
    expect(applyFormPatch(state, { location: '高雄市巨蛋' }).region).toBe('南部');
  });

  it('上次的結束時間剛好是開始＋2 小時：維持自動，改開始時間會跟著換', () => {
    const state = applyLastEvent(fresh(), last({ endTime: '21:00' }), ALL);
    expect(state.endTime).toBe('21:00');
    expect(applyFormPatch(state, { startTime: '21:00' }).endTime).toBe('23:00');
  });

  it('上次的地區是使用者自己選的：改地點不覆蓋', () => {
    const state = applyLastEvent(fresh(), last({ location: '大安運動中心' }), ALL);
    expect(applyFormPatch(state, { location: '高雄市巨蛋' }).region).toBe('北部');
  });

  it('沒有加值權限不帶費用；俱樂部入口的運動不換掉', () => {
    const state = applyLastEvent({ ...fresh(), sportTag: 'badminton' }, last(), { canUseAddons: false, keepSport: true });
    expect(state).toMatchObject({ feeEnabled: false, sportTag: 'badminton', location: '台北市大安運動中心' });
  });

  it('已手動取的名稱不被換掉', () => {
    expect(applyLastEvent(applyFormPatch(fresh(), { title: '老朋友團' }), last(), ALL).title).toBe('老朋友團');
  });
});
