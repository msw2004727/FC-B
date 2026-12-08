/**
 * 俱樂部設定彈窗。
 *
 * 對應 A js/modules/team/team-detail.js：
 * - 620–637：設定項目與 switch DOM。
 * - 639–726：分類選項、分類判定與設定 body。
 * - 728–769：開啟、權限守衛與逐控制項寫入。
 * - 771–830：分類、邀請、主題色、遮罩與欄位顯示。
 * 對應 A pages/team.html 的 #team-detail-settings-modal。
 *
 * 欄位對照表（A ↔ B，同名同型）：
 * - type ↔ type：none | competitive | education | leisure。
 * - teachingEnabled ↔ teachingEnabled：boolean。
 * - eduSettings ↔ eduSettings：保留既有內容的教學設定物件。
 *   B patch 的 null 是刪除指令，由寫入層轉換為 A 的 deleteField 語意。
 * - allowMemberInvite ↔ allowMemberInvite：boolean。
 * - allowDupJersey ↔ allowDupJersey：boolean（缺值＝允許）。
 * - themeColor ↔ themeColor：色碼字串或 null（預設）。
 * - themeOverlayEnabled ↔ themeOverlayEnabled：boolean。
 * - detailVisibility ↔ detailVisibility：各欄位 boolean 的完整物件。
 *
 * Rules 邊界：依本卡契約，teams 更新只接受主席三欄位所認定的身分
 * 或 team.manage_all，與 canEditTeamSettings 一致；UI 不自行擴充身分判定。
 * 最終授權仍由 Rules 執行。本路徑沒有 opLog、通知或額外資料寫入。
 */
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { useLegacyT, useT } from '@/i18n/i18n';
import { lockBody } from '@/ui/Modal';
import { BusySpinner } from '@/ui/BusySpinner';
import { toast } from '@/ui/Toast';

import { canEditTeamSettings, canManageAnyTeamFields } from '../../club-policy';
import { isUserCapabilityTeam } from '../../data/team-source';
import { getTeamDetailVisibility } from '../../data/team-detail-model';
import {
  getTeamCategoryMeta,
  getTeamCategoryOptions,
  getTeamThemeColor,
  normalizeTeamCategory,
  normalizeTeamThemeColor,
} from '../../data/team-list-model';
import {
  saveTeamSettingsPatch,
  type TeamSettingsPatch,
} from '../../data/teams-write';
import type {
  ClubViewer,
  TeamCategoryKey,
  TeamDoc,
} from '../../data/types';
import { TeamTransferSection, type TeamTransferSectionProps } from './TeamTransferSection';

export interface TeamSettingsModalProps {
  team: TeamDoc;
  viewer: ClubViewer;
  onClose: () => void;
  /** 每次寫入成功後呼叫；回傳 Promise 時會等待完成。 */
  onSaved: () => void | Promise<void>;
  /** 開啟基本資料編輯流程，由父層接線。 */
  onEditBasic: () => void;
  /** T-090d：自建俱樂部擁有者的刪除入口，由父層判斷與接線；未提供時不顯示刪除鈕。 */
  onDeleteTeam?: () => void;
  /** 刪除進行中：按鈕停用並顯示「刪除中...」。 */
  deleting?: boolean;
  /** T-090h：自建俱樂部擁有者的轉移主席區塊（刪除鈕上方），由父層判斷與接線；未提供時不顯示。 */
  transfer?: Pick<TeamTransferSectionProps, 'candidates' | 'loadFailed' | 'onTransferred'>;
}

// C1（R-UI-026）：A 搬來的每列說明句全刪（站長核可）；「無」改「其他」。
// 「俱樂部課程」等課程上線再出現；「俱樂部賽事」「戰績」「半透明遮罩」B 沒有作用，先隱藏（資料照舊保留）。
const CATEGORY_LABEL: Record<TeamCategoryKey, string> = {
  none: '其他',
  competitive: '競技',
  education: '教學',
  leisure: '休閒',
};

const VISIBILITY_KEYS = ['events', 'courses', 'matches', 'info', 'bio', 'record', 'members'] as const;
const VISIBILITY_ITEMS: ReadonlyArray<{ key: VisibilityKey; labelKey: string }> = [
  { key: 'events', labelKey: 'clubs.section.events' },
  { key: 'info', labelKey: 'clubs.section.info' },
  { key: 'bio', labelKey: 'clubs.section.bio' },
  { key: 'members', labelKey: 'clubs.section.members' },
];

type VisibilityKey = (typeof VISIBILITY_KEYS)[number];
type Control = HTMLInputElement | HTMLButtonElement;

interface PendingSettings {
  source: TeamDoc;
  patch: TeamSettingsPatch;
  control: Control;
  busy: boolean;
}

function isVisibilityKey(key: string): key is VisibilityKey {
  return (VISIBILITY_KEYS as readonly string[]).includes(key);
}

function isSameSettingsTeam(left: TeamDoc, right: TeamDoc): boolean {
  // ASSUMPTION: _docId 優先識別寫入文件，缺少時使用 id；無識別碼時只接受同一物件。
  const leftId = left._docId ?? left.id;
  const rightId = right._docId ?? right.id;
  return leftId != null && rightId != null
    ? leftId === rightId
    : left === right;
}

function retainUnreflectedSettings(
  patch: TeamSettingsPatch,
  team: TeamDoc,
): TeamSettingsPatch {
  const source = team as unknown as Record<string, unknown>;
  const remaining: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(patch)) {
    const actual = source[key];
    if (key === 'detailVisibility' && value !== null && typeof value === 'object') {
      const actualVisibility = actual !== null && typeof actual === 'object'
        ? actual as Record<string, unknown>
        : {};
      const visibility = Object.fromEntries(
        Object.entries(value).filter(([subKey, subValue]) =>
          actualVisibility[subKey] !== subValue),
      );
      if (Object.keys(visibility).length > 0) remaining[key] = visibility;
      continue;
    }

    const reflected = value !== null && typeof value === 'object'
      ? JSON.stringify(actual) === JSON.stringify(value)
      : actual === value;
    if (!reflected) remaining[key] = value;
  }

  return remaining as TeamSettingsPatch;
}

export function TeamSettingsModal(props: TeamSettingsModalProps): JSX.Element {
  const { team, viewer } = props;
  const lt = useLegacyT();
  const t = useT();
  // 12-07 俱樂部統一（F3、站長 D1）：管理員可改教學旗標與課程設定；其他人改分類只連動 teachingEnabled。
  const manageAny = canManageAnyTeamFields(viewer);
  // T-090：自建俱樂部的非管理員仍不出教學分類——現行 Rules 拒絕；第 3 批 Rules 上線後另版拿掉這個限制。
  const educationHidden = isUserCapabilityTeam(team) && !manageAny;
  const [pending, setPending] = useState<PendingSettings | null>(null);
  const [transferring, setTransferring] = useState(false);
  const confirmed = useRef<{ source: TeamDoc; patch: TeamSettingsPatch }>({
    source: team,
    patch: {},
  });
  // 同隊新引用只清除已反映的成功值；舊內容不能清掉尚未同步的成功基準。
  if (confirmed.current.source !== team) {
    confirmed.current = {
      source: team,
      patch: isSameSettingsTeam(confirmed.current.source, team)
        ? retainUnreflectedSettings(confirmed.current.patch, team)
        : {},
    };
  }
  const alive = useRef(true);
  const writing = useRef(false);
  const latest = useRef(props);
  const closeButton = useRef<HTMLButtonElement>(null);
  const themeColorInput = useRef<HTMLInputElement>(null);
  const themeColorChange = useRef<((input: HTMLInputElement) => void) | null>(null);
  latest.current = props;

  useEffect(() => {
    alive.current = true;
    const unlock = lockBody(document.body);
    const releaseBack = pushOverlay(() => {
      latest.current.onClose();
      return true;
    });
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onClose();
    };
    document.addEventListener('keydown', handleKey, true);
    closeButton.current?.focus();

    return () => {
      alive.current = false;
      releaseBack();
      unlock();
      document.removeEventListener('keydown', handleKey, true);
    };
  }, []);

  // 顯示順序：prop → 已成功寫入 → 同一 prop 的進行中 patch。
  const optimistic = pending?.source === team ? pending.patch : undefined;
  const patch: TeamSettingsPatch = {
    ...confirmed.current.patch,
    ...optimistic,
  };
  const detailVisibility = {
    ...(team.detailVisibility && typeof team.detailVisibility === 'object'
      ? team.detailVisibility
      : {}),
    ...confirmed.current.patch.detailVisibility,
    ...optimistic?.detailVisibility,
  };
  const category = patch.type ?? (getTeamCategoryMeta(team)?.key ?? 'competitive');
  const visibility = {
    ...getTeamDetailVisibility(team),
    ...detailVisibility,
  };
  const memberInvite = patch.allowMemberInvite ?? (team.allowMemberInvite !== false);
  const dupJersey = patch.allowDupJersey ?? (team.allowDupJersey !== false);
  const themeColor = patch.themeColor !== undefined
    ? patch.themeColor ?? ''
    : getTeamThemeColor(team);
  const eduSettings = patch.eduSettings !== undefined
    ? patch.eduSettings
    : team.eduSettings;

  function isBusy(control: Control | null): boolean {
    return !!pending?.busy && pending.control === control;
  }

  async function commit(
    updates: TeamSettingsPatch,
    revert: () => void,
    control: Control,
  ): Promise<void> {
    if (!canEditTeamSettings(viewer, team)) {
      revert();
      toast.show({
        message: lt('您沒有編輯此俱樂部的權限', '您沒有編輯此俱樂部的權限'),
        tone: 'error',
      });
      return;
    }
    if (writing.current) {
      revert();
      return;
    }

    writing.current = true;
    control.disabled = true;
    setPending({ source: team, patch: updates, control, busy: true });

    try {
      await saveTeamSettingsPatch(team, updates);
      if (!alive.current) return;

      const currentTeam = latest.current.team;
      if (isSameSettingsTeam(team, currentTeam)) {
        const previous = isSameSettingsTeam(confirmed.current.source, currentTeam)
          ? confirmed.current.patch
          : {};
        const successful: TeamSettingsPatch = {
          ...previous,
          ...updates,
          ...(updates.detailVisibility !== undefined
            ? {
                detailVisibility: {
                  ...previous.detailVisibility,
                  ...updates.detailVisibility,
                },
              }
            : {}),
        };
        confirmed.current = {
          source: currentTeam,
          patch: retainUnreflectedSettings(successful, currentTeam),
        };
      }

      try {
        await latest.current.onSaved();
      } catch (error) {
        // 寫入已完成；重讀失敗不可回報為寫入失敗或回復已寫入資料。
        console.error('[TeamSettingsModal] onSaved', error);
      }

      if (alive.current) {
        toast.show({
          message: lt('設定已更新', '設定已更新'),
          tone: 'success',
        });
      }
    } catch (error) {
      console.error('[TeamSettingsModal]', error);
      if (alive.current) {
        revert();
        toast.show({
          message: lt('設定更新失敗，請稍後再試', '設定更新失敗，請稍後再試'),
          tone: 'error',
        });
      }
    } finally {
      writing.current = false;
      if (alive.current) {
        control.disabled = false;
        // 成功值已移入 confirmed；失敗只移除本次樂觀值。
        setPending(null);
      }
    }
  }

  // 每次 render 更新閉包，原生 listener 始終使用最新 team、viewer 與 commit。
  themeColorChange.current = (input): void => {
    const color = normalizeTeamThemeColor(input.value);
    const revert = (): void => {
      input.value = themeColor || '#0d9488';
    };
    if (!color) {
      revert();
      toast.show({
        message: lt('主題色格式不正確', '主題色格式不正確'),
        tone: 'error',
      });
      return;
    }
    void commit({ themeColor: color }, revert, input);
  };

  useEffect(() => {
    const input = themeColorInput.current;
    if (!input) return;

    // 避開 compat 的 onChange 映射，只在原生 change 確認選色時寫入。
    const handleChange = (): void => {
      themeColorChange.current?.(input);
    };
    input.addEventListener('change', handleChange);
    return () => {
      input.removeEventListener('change', handleChange);
    };
  }, []);

  function renderSwitch(
    label: string,
    checked: boolean,
    makePatch: (next: boolean) => TeamSettingsPatch,
    field: 'allowMemberInvite' | 'allowDupJersey' | VisibilityKey,
  ): JSX.Element {
    const disabled = !!pending?.busy && (
      field === 'allowMemberInvite' || field === 'allowDupJersey'
        ? pending.patch[field] !== undefined
        : pending.control.getAttribute('data-visibility-key') === field
    );

    return (
      <label class="td-settings-switch" aria-label={label}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          data-visibility-key={isVisibilityKey(field) ? field : undefined}
          onChange={(event) => {
            const input = event.currentTarget;
            const next = input.checked;
            // 用事件前的顯示值還原，包含權限拒絕與 ref 鎖拒絕的情況。
            const revert = (): void => { input.checked = checked; };
            commit(makePatch(next), revert, input);
          }}
        />
        <span class="td-settings-switch-track">
          <span class="td-settings-switch-thumb"></span>
        </span>
      </label>
    );
  }

  function changeCategory(value: TeamCategoryKey, button: HTMLButtonElement): void {
    const key = normalizeTeamCategory(value);
    // B 的小改良：目前分類不重複寫入；結果資料與 A 相同。
    if (key === category) return;
    const isTeaching = key === 'education';
    // 非管理員：eduSettings 只限管理員（Rules isScopedTeamUpdateSafe）。顧問 §3.1388：只有改前或改後有一邊是教學才連動送
    // teachingEnabled（值＝改後是否教學）；非教學改非教學不送，以免關掉管理員開的教學。取代原「非管理員改分類一律送 teachingEnabled」。
    if (!manageAny) {
      const touchesEducation = isTeaching || normalizeTeamCategory(patch.type ?? team.type) === 'education';
      commit(touchesEducation ? { type: key, teachingEnabled: isTeaching } : { type: key }, () => {
        // 分類由 prop / confirmed / pending 推導；失敗只清除 pending。
      }, button);
      return;
    }
    commit({
      type: key,
      teachingEnabled: isTeaching,
      eduSettings: isTeaching
        ? {
            ...(eduSettings ?? {}),
            acceptingStudents: eduSettings?.acceptingStudents !== false,
            teachingEnabled: true,
          }
        : null,
    }, () => {
      // 分類由 prop / confirmed / pending 推導；失敗只清除 pending。
    }, button);
  }

  const memberInviteLabel = t('clubs.settings.memberInvite');
  const dupJerseyLabel = t('clubs.settings.dupJersey');
  const themeLabel = t('clubs.settings.themeColor');
  const typeLabel = t('clubs.settings.type');

  return createPortal(
    <div class="legacy-ui">
      <div class="modal-overlay open" aria-hidden="true" />
      <div
        class="modal open"
        id="team-detail-settings-modal"
        data-no-backdrop-close="1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-detail-settings-title"
      >
        <div class="modal-header">
          <h3 id="team-detail-settings-title">{lt('俱樂部設定', '俱樂部設定')}</h3>
          <button
            ref={closeButton}
            type="button"
            class="modal-close"
            aria-label={lt('關閉', '關閉')}
            onClick={() => latest.current.onClose()}
          >
            ✕
          </button>
        </div>
        <div class="modal-body">
          <div id="team-detail-settings-body">
            <div class="td-settings-group">
              <div class="td-settings-row td-settings-row-primary td-category-settings-row">
                <div>
                  <strong>{typeLabel}</strong>
                </div>
                <div
                  class="td-category-tag-group"
                  role="radiogroup"
                  aria-label={typeLabel}
                >
                  {getTeamCategoryOptions()
                    // 管理員已設成教學時仍顯示目前分類（點它不會重複寫入），避免沒有選中項。
                    .filter((option) => !educationHidden || option.key !== 'education' || category === 'education')
                    .map((option) => {
                    const active = option.key === category;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        class={`td-category-tag-btn td-category-tag-${option.key}${active ? ' active' : ''}`}
                        aria-pressed={active}
                        disabled={!!pending?.busy
                          && pending.control.classList.contains(`td-category-tag-${option.key}`)}
                        onClick={(event) => changeCategory(option.key, event.currentTarget)}
                      >
                        <strong>
                          {option.key === 'none'
                            ? t('clubs.category.none')
                            : lt(option.labelKey, CATEGORY_LABEL[option.key])}
                        </strong>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div class="td-settings-row">
                <div>
                  <strong>{memberInviteLabel}</strong>
                </div>
                {renderSwitch(
                  memberInviteLabel,
                  memberInvite,
                  (checked) => ({ allowMemberInvite: checked }),
                  'allowMemberInvite',
                )}
              </div>
              <div class="td-settings-row">
                <div>
                  <strong>{dupJerseyLabel}</strong>
                </div>
                {renderSwitch(
                  dupJerseyLabel,
                  dupJersey,
                  (checked) => ({ allowDupJersey: checked }),
                  'allowDupJersey',
                )}
              </div>
              <div class="td-settings-row td-theme-settings-row">
                <div>
                  <strong>{themeLabel}</strong>
                </div>
                <div class="td-theme-control">
                  <span
                    class="td-theme-current"
                    style={themeColor ? { background: themeColor } : undefined}
                  ></span>
                  <input
                    ref={themeColorInput}
                    class="td-theme-color-input"
                    type="color"
                    value={themeColor || '#0d9488'}
                    aria-label={themeLabel}
                    disabled={!!pending?.busy
                      && pending.control.classList.contains('td-theme-color-input')}
                  />
                  <button
                    type="button"
                    class="td-theme-reset-btn"
                    disabled={!!pending?.busy
                      && pending.control.classList.contains('td-theme-reset-btn')}
                    onClick={(event) => {
                      const button = event.currentTarget;
                      if (isBusy(button)) return;
                      commit({ themeColor: null }, () => {
                        // 清除 pending 後由 confirmed 覆蓋 prop 還原色碼與圓點。
                      }, button);
                    }}
                  >
                    {lt('預設', '預設')}
                  </button>
                </div>
              </div>
            </div>
            <div class="td-settings-group">
              <div class="td-settings-title">{t('clubs.settings.detailSections')}</div>
              {VISIBILITY_ITEMS
                .map((item) => {
                  const label = t(item.labelKey);
                  return (
                    <div class="td-settings-row" key={item.key}>
                      <div>
                        <strong>{label}</strong>
                      </div>
                      {renderSwitch(label, visibility[item.key] !== false, (checked) => {
                        const current = { ...detailVisibility };
                        current[item.key] = checked;
                        return { detailVisibility: current };
                      }, item.key)}
                    </div>
                  );
                })}
            </div>
            <button
              class="outline-btn td-settings-edit-btn"
              type="button"
              onClick={() => latest.current.onEditBasic()}
            >
              {lt('編輯基本資料', '編輯基本資料')}
            </button>
            {props.transfer ? (
              <TeamTransferSection
                team={team}
                viewerUid={viewer.uid}
                candidates={props.transfer.candidates}
                loadFailed={props.transfer.loadFailed}
                disabled={props.deleting === true}
                onBusyChange={setTransferring}
                onTransferred={props.transfer.onTransferred}
              />
            ) : null}
            {/* 12-07 俱樂部統一（Opus 審查美感 P3、顧問 §3.1393）：刪除鈕與轉移區塊拉開並加分隔線。 */}
            {props.onDeleteTeam ? (
              <div class="td-settings-danger-zone">
              <button
                class="outline-btn td-settings-edit-btn td-settings-delete-btn"
                type="button"
                disabled={props.deleting === true || transferring}
                aria-busy={props.deleting === true ? 'true' : undefined}
                onClick={() => latest.current.onDeleteTeam?.()}
              >
                {props.deleting === true ? <BusySpinner tone="current" class="busy-spinner--gap" /> : null}
                {props.deleting === true ? lt('刪除中...', '刪除中...') : lt('刪除俱樂部', '刪除俱樂部')}
              </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
