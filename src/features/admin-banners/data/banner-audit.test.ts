import { describe, expect, it, vi } from 'vitest';
import {
  BANNER_AUDIT_ACTION,
  BANNER_AUDIT_REASON,
  BANNER_OPLOG_TYPES,
  ENABLE_BANNER_AUDIT_LOG,
  ENABLE_BANNER_OPLOG,
  buildBannerOpLogEntry,
  describeBannerChanges,
  recordBannerOpLog,
  recordBannerTransitionAudit,
} from './banner-audit';
import type { BannerSaveWrite, BannerSlot, BannerTransition } from './banner-model';

const T: BannerTransition = {
  docId: 'ban1',
  id: 'ban1',
  label: '春季聯賽',
  from: 'scheduled',
  to: 'active',
  reason: 'publish_due',
  publishAt: '2026/10/27 10:00',
  unpublishAt: '',
};
const ACTOR = { uid: 'u_admin', displayName: '管理員' };
const ENTRY = { type: 'banner_toggle', typeName: 'Banner 上下架', content: '下架「春季聯賽」(ban1)' };

describe('recordBannerTransitionAudit（writeAuditLog，只用於惰性轉換；F3：旗標預設關閉）', () => {
  it('旗標預設關閉：借用 admin_user_edit 會污染稽核軌跡，在 Functions 有專用 action 前不送', async () => {
    expect(ENABLE_BANNER_AUDIT_LOG).toBe(false);
    const callFn = vi.fn().mockResolvedValue({ success: true });
    await recordBannerTransitionAudit(T, { callFn: callFn as never });
    expect(callFn).not.toHaveBeenCalled();
  });

  it('旗標明確關閉：不送', async () => {
    const callFn = vi.fn().mockResolvedValue({ success: true });
    await recordBannerTransitionAudit(T, { enabled: false, callFn: callFn as never });
    expect(callFn).not.toHaveBeenCalled();
  });

  it('旗標開啟：請求形狀固定（白名單內的 action、meta 只放允許的鍵）', async () => {
    const callFn = vi.fn().mockResolvedValue({ success: true });
    await recordBannerTransitionAudit(T, { enabled: true, callFn: callFn as never });
    expect(callFn).toHaveBeenCalledTimes(1);
    expect(callFn).toHaveBeenCalledWith('writeAuditLog', {
      action: BANNER_AUDIT_ACTION,
      targetType: 'system',
      targetId: 'ban1',
      targetLabel: 'banner:ban1',
      result: 'success',
      source: 'web',
      meta: { reasonCode: BANNER_AUDIT_REASON, statusFrom: 'scheduled', statusTo: 'active' },
    });
    // functions/index.js ALLOWED_AUDIT_ACTIONS 目前沒有橫幅動作，暫借 admin_user_edit；專用 action 上線後改常數即可。
    expect(BANNER_AUDIT_ACTION).toBe('admin_user_edit');
  });

  it('失敗只 warn，不丟錯', async () => {
    const warn = vi.fn();
    const callFn = vi.fn().mockRejectedValue(new Error('invalid-argument'));
    await expect(
      recordBannerTransitionAudit(T, { enabled: true, callFn: callFn as never, warn }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[banners] writeAuditLog failed', expect.any(Error));
  });
});

describe('buildBannerOpLogEntry（A 沒有橫幅 _writeOpLog，B 新增的措辭）', () => {
  it('四種 type 與中文名稱', () => {
    expect(BANNER_OPLOG_TYPES).toEqual({
      edit: { type: 'banner_edit', typeName: '編輯 Banner' },
      toggle: { type: 'banner_toggle', typeName: 'Banner 上下架' },
      consent: { type: 'banner_consent', typeName: '同意 App 內開啟' },
      delete: { type: 'banner_delete', typeName: '刪除 Banner' },
      auto: { type: 'banner_auto', typeName: 'Banner 自動切換' },
    });
  });

  describe('儲存：列出這次改了什麼，沒改的不列', () => {
    const before = {
      status: 'active', slotName: '春季聯賽', image: 'https://img.example/a.webp', title: '舊', subtitle: '副',
      titleColor: '#ffffff', subtitleColor: '#e5edf8', linkUrl: 'https://a.example/old?token=1', inAppUrl: '',
      publishAt: '2026/10/01 10:00', unpublishAt: '',
    } as Partial<BannerSlot>;
    const same = { ...before, unpublishAt: null } as unknown as BannerSaveWrite;

    it.each<[string, Partial<BannerSaveWrite>, string[]]>([
      ['沒改（啟用時間每次都會更新，不算）', { publishAt: '2026/12/30 12:00' }, []],
      ['上傳新圖', { image: 'https://img.example/b.webp' }, ['上傳新圖']],
      ['移除圖片', { image: null }, ['移除圖片']],
      ['標題與說明', { title: '新', subtitle: '' }, ['大標題', '小標題']],
      ['字色、名稱', { titleColor: '#000000', slotName: '夏季' }, ['廣告位名稱', '字色']],
      ['連結只寫主機名與路徑', { linkUrl: 'https://b.example/new?uid=9#x' }, ['連結 a.example/old → b.example/new']],
      ['只改參數', { linkUrl: 'https://a.example/old?token=2' }, ['連結 a.example/old 的參數']],
      ['拿掉連結', { linkUrl: '' }, ['連結 a.example/old → 無']],
      ['開啟在 App 內開啟', { inAppUrl: 'https://a.example/old?token=1' }, ['在 App 內開啟：開']],
      ['預約', { status: 'scheduled', publishAt: '2027/01/01 00:00' }, ['預約 2027/01/01 00:00 啟用']],
      ['設結束時間', { unpublishAt: '2027/01/31 00:00' }, ['結束時間 2027/01/31 00:00']],
    ])('%s', (_name, over, expected) => {
      const changes = describeBannerChanges(before, { ...same, ...over });
      expect(changes).toEqual(expected);
      expect(changes.join()).not.toMatch(/token|uid=/);
    });

    it('關掉在 App 內開啟、從下架改回啟用、取消結束時間', () => {
      const old = { ...before, status: 'expired', inAppUrl: before.linkUrl, unpublishAt: '2026/12/01 00:00' } as Partial<BannerSlot>;
      expect(describeBannerChanges(old, same)).toEqual(['在 App 內開啟：關', '立即啟用', '取消結束時間']);
    });

    it('內容格式', () => {
      const about = { kind: 'edit' as const, label: '春季聯賽', id: 'ban1' };
      expect(buildBannerOpLogEntry({ ...about, changes: ['上傳新圖', '大標題'] })).toEqual({
        type: 'banner_edit', typeName: '編輯 Banner', content: '編輯「春季聯賽」(ban1)：上傳新圖、大標題',
      });
      expect(buildBannerOpLogEntry({ ...about, changes: [] }).content).toBe('編輯「春季聯賽」(ban1)：沒有變更');
    });
  });

  it('下架／上架共用 banner_toggle（同 A 的 ann_toggle／ach_toggle）；刪除是 banner_delete', () => {
    expect(buildBannerOpLogEntry({ kind: 'delist', label: '春季聯賽', id: 'ban1' })).toEqual(ENTRY);
    expect(buildBannerOpLogEntry({ kind: 'relist', label: '春季聯賽', id: 'ban1' })).toEqual({
      type: 'banner_toggle',
      typeName: 'Banner 上下架',
      content: '上架「春季聯賽」(ban1)',
    });
    expect(buildBannerOpLogEntry({ kind: 'delete', label: '春季聯賽', id: 'ban1' })).toEqual({
      type: 'banner_delete',
      typeName: '刪除 Banner',
      content: '刪除「春季聯賽」(ban1)，已清空設定',
    });
  });

  it('惰性轉換：banner_auto，分「自動啟用」與「自動下架」', () => {
    expect(buildBannerOpLogEntry({ kind: 'auto', label: '春季聯賽', id: 'ban1', to: 'active' })).toEqual({
      type: 'banner_auto',
      typeName: 'Banner 自動切換',
      content: '「春季聯賽」(ban1)預約時間已到，自動啟用',
    });
    expect(buildBannerOpLogEntry({ kind: 'auto', label: '春季聯賽', id: 'ban1', to: 'expired' })).toEqual({
      type: 'banner_auto',
      typeName: 'Banner 自動切換',
      content: '「春季聯賽」(ban1)結束時間已到，自動下架',
    });
  });

  it('content 不含 UID 或網址', () => {
    const all = [
      buildBannerOpLogEntry({ kind: 'edit', label: 'x', id: 'ban1', changes: ['上傳新圖'] }),
      buildBannerOpLogEntry({ kind: 'delist', label: 'x', id: 'ban1' }),
      buildBannerOpLogEntry({ kind: 'auto', label: 'x', id: 'ban1', to: 'expired' }),
    ];
    for (const entry of all) expect(entry.content).not.toMatch(/https?:|u_/);
  });
});

describe('recordBannerOpLog（operationLogs，旗標保留、預設開）', () => {
  it('旗標預設開', () => {
    expect(ENABLE_BANNER_OPLOG).toBe(true);
  });

  it('沒指定旗標時用預設（開）：寫入，actorUid ＝呼叫者 UID，operator ＝顯示名稱', async () => {
    const writeOpLog = vi.fn().mockResolvedValue(undefined);
    await recordBannerOpLog(ENTRY, ACTOR, { writeOpLog });
    expect(writeOpLog).toHaveBeenCalledTimes(1);
    expect(writeOpLog).toHaveBeenCalledWith({ ...ENTRY, actorUid: 'u_admin', operator: '管理員' });
    // 不寫 uid 欄位（只有 actorUid）。
    expect(Object.keys(writeOpLog.mock.calls[0]![0] as object)).not.toContain('uid');
  });

  it('旗標關閉：不呼叫 writeOpLog', async () => {
    const writeOpLog = vi.fn();
    await recordBannerOpLog(ENTRY, ACTOR, { opLogEnabled: false, writeOpLog });
    expect(writeOpLog).not.toHaveBeenCalled();
  });

  it('旗標開啟：呼叫 writeOpLog', async () => {
    const writeOpLog = vi.fn().mockResolvedValue(undefined);
    await recordBannerOpLog(ENTRY, ACTOR, { opLogEnabled: true, writeOpLog });
    expect(writeOpLog).toHaveBeenCalledTimes(1);
  });

  it('沒有顯示名稱時 operator 用「系統」', async () => {
    const writeOpLog = vi.fn().mockResolvedValue(undefined);
    await recordBannerOpLog(ENTRY, { uid: 'u1', displayName: '  ' }, { writeOpLog });
    await recordBannerOpLog(ENTRY, { uid: 'u1' }, { writeOpLog });
    expect(writeOpLog).toHaveBeenNthCalledWith(1, expect.objectContaining({ operator: '系統', actorUid: 'u1' }));
    expect(writeOpLog).toHaveBeenNthCalledWith(2, expect.objectContaining({ operator: '系統', actorUid: 'u1' }));
  });

  it('writeOpLog 失敗只 warn，不丟錯', async () => {
    const warn = vi.fn();
    const writeOpLog = vi.fn().mockRejectedValue(new Error('permission-denied'));
    await expect(recordBannerOpLog(ENTRY, ACTOR, { writeOpLog, warn })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('[banners] writeOpLog failed', expect.any(Error));
  });
});
