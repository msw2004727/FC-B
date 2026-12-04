/**
 * 小組邀請連結彈窗（設計書 §5.3）：建立（3/7/15/30 天或永久）、列清單、複製、分享、刪除。
 *
 * 需要的 CSS class（皆 `sg-iv-` 前綴，由統籌寫入 subgroup-sheets.css 或新檔）：
 * - .sg-iv-days                       天數選擇外框（radio 橫排）
 * - .sg-iv-day                        單一 radio 按鈕
 * - .sg-iv-day[aria-checked="true"]   選中樣式
 * - .sg-iv-create                     建立列（按鈕靠右或拉滿）
 * - .sg-iv-row                        清單列（沿用 .sg-row 的 grid，追加）
 * - .sg-iv-info                       剩餘時間＋天數標籤
 * - .sg-iv-risk                       底部風險提示（沿用 .sg-meta）
 * - #sg-iv-revoke-confirm .app-confirm-ok  刪除確認鈕（危險色，比照 #sg-delete-confirm）
 */
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { toast } from '@/ui/Toast';
import type { TeamSubgroup } from '../../data/subgroups';
import type { TeamDoc } from '../../data/types';
import type { SubgroupT } from '../../subgroups-i18n';
import {
  buildInviteShareText,
  copyText,
  createInvite,
  formatRemaining,
  inviteErrorKey,
  inviterRoleLabel,
  listInvites,
  revokeInvite,
  shareText,
  type CreatedInvite,
  type InviteDays,
  type SubgroupInviteItem,
} from '../../data/subgroup-invites';

export interface TeamSubgroupInviteSheetProps {
  st: SubgroupT;
  teamDocId: string;
  group: TeamSubgroup;
  team: TeamDoc;
  viewerUid: string;
  nickname: string;
  onClose: () => void;
}

const INVITE_MAX_OPEN = 5; // 與後端 MAX_OPEN_PER_SUBGROUP 一致

const DAY_OPTIONS: ReadonlyArray<{ value: InviteDays; key: string }> = [
  { value: 3, key: 'subgroups.invite.days3' },
  { value: 7, key: 'subgroups.invite.days7' },
  { value: 15, key: 'subgroups.invite.days15' },
  { value: 30, key: 'subgroups.invite.days30' },
  { value: null, key: 'subgroups.invite.daysForever' },
];

/** 天數標籤：null → forever；3/7/15/30 → days{N}；其他（不會發生）→ 不另顯示。 */
function dayLabelKey(days: number | null | undefined): string | null {
  if (days === null || days === undefined) return 'subgroups.invite.forever';
  if (days === 3 || days === 7 || days === 15 || days === 30) return `subgroups.invite.days${days}`;
  return null;
}

function codeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return '';
}

export function TeamSubgroupInviteSheet({
  st,
  teamDocId,
  group,
  team,
  viewerUid,
  nickname,
  onClose,
}: TeamSubgroupInviteSheetProps): JSX.Element {
  const [items, setItems] = useState<SubgroupInviteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<InviteDays>(7);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const load = async (): Promise<void> => {
    setLoading(true);
    setError(false);
    try {
      const list = await listInvites(teamDocId, group.id);
      setItems(list);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // 只在 teamDocId／group.id 變動時重讀；st 不列入避免字典重載造成重複請求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamDocId, group.id]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  // 仍有效的連結數（過期的後端已釋放名額）；達上限就停用建立鈕，不等按下去才報錯。
  const activeCount = items.filter((x) => x.expiresAtMs > nowMs).length;
  const atLimit = activeCount >= INVITE_MAX_OPEN;

  const handleCreate = async (): Promise<void> => {
    if (busy || atLimit) return;
    setBusy(true);
    try {
      const created: CreatedInvite = await createInvite(teamDocId, group.id, days);
      const item: SubgroupInviteItem = {
        ivId: created.ivId,
        sgi: created.sgi,
        sgId: created.sgId,
        sgGen: group.gen,
        expiresAtMs: created.expiresAtMs,
        days: created.days,
        createdAtMs: Date.now(),
        createdByUid: viewerUid,
        url: created.url,
      };
      setItems((prev) => [item, ...prev]);
    } catch (e) {
      toast.show({ message: st(inviteErrorKey(e)), tone: 'error' });
      const code = codeOf(e);
      if (code === 'INVITE_LIMIT' || code === 'CREATE_DAILY_LIMIT') {
        void load();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (item: SubgroupInviteItem): Promise<void> => {
    const ok = await copyText(item.url);
    toast.show({
      message: st(ok ? 'subgroups.invite.copied' : 'subgroups.invite.copyFailed'),
      tone: ok ? 'success' : 'error',
    });
  };

  const handleShare = async (item: SubgroupInviteItem): Promise<void> => {
    const text = buildInviteShareText({
      clubName: team.name ?? '',
      roleLabel: inviterRoleLabel(team, viewerUid),
      nickname,
      sgName: group.name,
      expiresAtMs: item.expiresAtMs,
      url: item.url,
    });
    const result = await shareText(text);
    if (result === 'copied') {
      toast.show({ message: st('subgroups.invite.copied'), tone: 'success' });
    } else if (result === 'failed') {
      toast.show({ message: st('subgroups.invite.copyFailed'), tone: 'error' });
    }
  };

  const handleRevoke = async (ivId: string): Promise<void> => {
    setBusy(true);
    try {
      await revokeInvite(teamDocId, ivId);
      setItems((prev) => prev.filter((x) => x.ivId !== ivId));
    } catch {
      toast.show({ message: st('subgroups.invite.error'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open
      class="sg-panel"
      title={st('subgroups.invite.title', { name: group.name })}
      onClose={onClose}
      footer={(
        <div class="sg-footer">
          <Button variant="secondary" onClick={onClose}>{st('subgroups.invite.close')}</Button>
        </div>
      )}
    >
      <div class="sg-body">
        <div class="sg-iv-days" role="radiogroup" aria-label={st('subgroups.invite.daysLabel')}>
          {DAY_OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={days === o.value}
              class="sg-iv-day"
              disabled={busy}
              onClick={() => setDays(o.value)}
            >
              {st(o.key)}
            </button>
          ))}
        </div>

        <div class="sg-iv-create">
          <Button
            variant="primary"
            disabled={busy || atLimit}
            loading={busy}
            onClick={() => { void handleCreate(); }}
          >
            {st('subgroups.invite.create')}
          </Button>
          {atLimit && <p class="sg-meta" role="status">{st('subgroups.invite.limitReached')}</p>}
        </div>

        {loading && <p class="sg-meta" aria-live="polite">{'\u00a0'}</p>}
        {!loading && error && <p class="sg-meta" role="alert">{st('subgroups.invite.error')}</p>}
        {!loading && !error && items.length === 0 && (
          <p class="sg-meta">{st('subgroups.invite.empty')}</p>
        )}
        {!loading && items.length > 0 && (
          <ul class="sg-list">
            {items.map((item) => {
              const d = item.days as number | null | undefined;
              const labelKey = dayLabelKey(d);
              return (
                <li class="sg-row sg-iv-row" key={item.ivId} data-invite-id={item.ivId}>
                  <div class="sg-iv-info">
                    <span class="sg-row-name">{formatRemaining(st, item.expiresAtMs, nowMs)}</span>
                    {labelKey && d !== null && d !== undefined && (
                      <span class="sg-row-count">{st(labelKey)}</span>
                    )}
                  </div>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => { void handleCopy(item); }}>
                    {st('subgroups.invite.copy')}
                  </Button>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => { void handleShare(item); }}>
                    {st('subgroups.invite.share')}
                  </Button>
                  <Button variant="danger" size="sm" disabled={busy} onClick={() => setConfirmRevokeId(item.ivId)}>
                    {st('subgroups.invite.revoke')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <p class="sg-meta sg-iv-risk">{st('subgroups.invite.riskNote')}</p>
      </div>

      {confirmRevokeId !== null && (
        <InviteRevokeConfirm
          st={st}
          onSettle={(ok) => {
            const id = confirmRevokeId;
            setConfirmRevokeId(null);
            if (ok && id) void handleRevoke(id);
          }}
        />
      )}
    </BottomSheet>
  );
}

// ── 刪除邀請連結確認框 ──────────────────────────────

export interface InviteRevokeConfirmProps {
  st: SubgroupT;
  onSettle: (ok: boolean) => void;
}

/**
 * 刪除邀請連結確認框：沿用全站 AppConfirm 的 .app-confirm-* 樣式與行為
 * （焦點先放「取消」、Esc 與實體返回鍵視為取消）。確認鈕紅色由 CSS 依 ID 指定。
 */
export function InviteRevokeConfirm({ st, onSettle }: InviteRevokeConfirmProps): JSX.Element | null {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;

  useLayoutEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      settleRef.current(false);
    };
    const releaseBack = pushOverlay(() => {
      settleRef.current(false);
      return true;
    });
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      releaseBack();
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div id="sg-iv-revoke-confirm" class="app-confirm-overlay open">
      <div
        class="app-confirm-box"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sg-iv-revoke-title"
        aria-describedby="sg-iv-revoke-note"
      >
        <div class="app-confirm-msg">
          <span id="sg-iv-revoke-title">{st('subgroups.invite.revokeConfirm')}</span>
          <span class="late-cancel-confirm-sub" id="sg-iv-revoke-note">{st('subgroups.invite.revokeNote')}</span>
        </div>
        <div class="app-confirm-btns">
          <button type="button" class="app-confirm-cancel" ref={cancelRef} onClick={() => settleRef.current(false)}>
            {st('subgroups.cancel')}
          </button>
          <button type="button" class="app-confirm-ok" onClick={() => settleRef.current(true)}>
            {st('subgroups.invite.revoke')}
          </button>
        </div>
      </div>
    </div>,
    portalTarget(),
  );
}

/** 同 TeamSubgroupDeleteConfirm：面板是 showModal 開的 dialog，確認框要掛進最上層 dialog 才不會被蓋住。 */
function portalTarget(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return (dialogs.length > 0 ? dialogs[dialogs.length - 1] : null) ?? document.body;
}
