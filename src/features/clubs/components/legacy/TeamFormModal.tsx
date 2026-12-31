/**
 * 新增／編輯俱樂部彈窗。DOM 照 A pages/team.html 建立俱樂部表單
 * （附件 .grok-input/A-team-form.html）。資料與送出全部走 useTeamForm。
 * open 為 false 時不掛載內層，hook 只在開啟時建立。
 */
import '../../legacy/team.css';
import '../../legacy/team-form.css';
import '@/features/events/legacy/activity.css';
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { useLegacyT, useT } from '@/i18n/i18n';
import { getSportKeySafe, getSportLabelByKey } from '@/features/events/data/sports';
import { lockBody } from '@/ui/Modal';
import { toast } from '@/ui/Toast';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';

import { SportChangeConfirmDialog } from './SportChangeConfirmDialog';
import { PlatformGlyph } from './TeamContactGlyph';
import { heldFieldAttrs, warmTextCheck } from '@/features/text-check/gate';
import type { TeamFormApi, TeamFormProps } from './use-team-form';
import { useTeamForm } from './use-team-form';
import { FRIENDS_ENABLED } from '@/core/hidden-features';
import { FriendMark } from '@/ui/FriendMark';

export function TeamFormModal(
  props: TeamFormProps & { open: boolean },
): JSX.Element | null {
  if (!props.open) return null;
  return <TeamFormModalBody {...props} />;
}

function settle(task: Promise<void>): void {
  // hook 內部已 toast；這裡只避免未處理拒絕（L-07）。
  task.catch(() => undefined);
}

function acceptedPreviewUrl(url: string | null): string | null {
  if (!url) return null;
  if (
    url.startsWith('https://')
    || url.startsWith('blob:')
    || url.startsWith('data:image/')
  ) {
    return url;
  }
  return null;
}

function coverStyle(url: string | null): string | undefined {
  const safe = acceptedPreviewUrl(url);
  if (!safe) return undefined;
  return `background-image:url(${JSON.stringify(safe)})`;
}

function ImageField({ id, label, uploadText, url, square = false, onPick }: {
  id: string;
  label: string;
  uploadText: string;
  url: string | null;
  square?: boolean;
  onPick(file: File): void;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const style = coverStyle(url);
  const open = (): void => inputRef.current?.click();
  return (
    <div class="ce-row">
      <label for={id}>{label}</label>
      <div
        id={`${id}-preview`}
        class={`ce-upload-placeholder ${square ? 'ct-crest' : 'ct-cover'}${style ? ' has-image' : ''}`}
        role="button"
        tabIndex={0}
        style={style}
        aria-label={uploadText}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          open();
        }}
      >
        {style ? null : (
          <>
            <span class="ce-upload-icon">+</span>
            <span class="ce-upload-text">{uploadText}</span>
          </>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        id={id}
        accept=".jpg,.jpeg,.png,.webp"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onPick(file);
        }}
      />
    </div>
  );
}

function CaptainLine({ text }: { text: string }): JSX.Element {
  const splitAt = text.indexOf('：');
  if (splitAt < 0) return <>{text}</>;
  const prefix = text.slice(0, splitAt + 1);
  const name = text.slice(splitAt + 1);
  return <>{prefix}<span style="color:var(--accent)">{name}</span></>;
}

function UserSuggest(props: {
  id: string;
  users: readonly { uid: string; name: string }[];
  onPick(uid: string): void;
  note?: string;
}): JSX.Element {
  const open = props.users.length > 0 || !!props.note;
  return (
    <div id={props.id} class={`team-user-suggest${open ? ' show' : ''}`}>
      {props.users.map((user) => (
        <button
          key={user.uid}
          type="button"
          class="team-user-suggest-item"
          onMouseDown={(event) => {
            event.preventDefault();
            props.onPick(user.uid);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            props.onPick(user.uid);
          }}
        >
          {/* 2026-12-11 站長：一般用戶不顯示 UID（原本名字下方印出 UID）。 */}
          <span class="tus-name">{FRIENDS_ENABLED && <FriendMark uid={user.uid} />}{user.name}</span>
        </button>
      ))}
      {props.note ? (
        <div style="padding:.4rem .6rem;font-size:.8rem;color:var(--text-muted)">{props.note}</div>
      ) : null}
    </div>
  );
}

function StaffTags(props: {
  id: string;
  tags: TeamFormApi['leaders']['tags'];
  onRemove(key: string): void;
  style?: string;
  /** T-090：唯讀時不顯示移除鈕。 */
  readOnly?: boolean;
}): JSX.Element {
  const lt = useLegacyT();
  const unresolved = lt('舊資料尚未連結用戶', '舊資料尚未連結用戶');
  return (
    <div id={props.id} style={props.style}>
      {props.tags.map((tag) => (
        <span
          key={tag.key}
          class="team-tag"
          title={tag.uid ? undefined : unresolved}
        >
          {tag.name}
          {props.readOnly ? null : (
            <button
              type="button"
              class="team-tag-x"
              aria-label={lt('移除', '移除')}
              onClick={() => props.onRemove(tag.key)}
            >
              ✕
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

function TeamFormModalBody(props: TeamFormProps & { open: boolean }): JSX.Element {
  const api = useTeamForm(props);
  const lt = useLegacyT();
  const t = useT();
  const idleRing = useActionRingControl();
  const latest = useRef(props);
  latest.current = props;
  const closeButton = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(api.busy);
  busyRef.current = api.busy;
  const cropperOpenRef = useRef(api.image.cropper != null);
  cropperOpenRef.current = api.image.cropper != null;
  // 改運動先確認：只在編輯、原本有填運動、而且真的換了別項時才問。
  const [sportAsk, setSportAsk] = useState<{ from: string; to: string } | null>(null);
  const sportAskRef = useRef(false);
  sportAskRef.current = sportAsk != null;
  const ltRef = useRef(lt);
  ltRef.current = lt;

  function closeIfIdle(): boolean {
    if (busyRef.current) {
      toast.show({
        message: ltRef.current('資料儲存中，請稍候', '資料儲存中，請稍候'),
      });
      return false;
    }
    latest.current.onClose();
    return true;
  }

  function save(): void {
    const from = api.mode === 'edit' ? getSportKeySafe(props.team?.sportTag) : '';
    const to = getSportKeySafe(api.values.sportTag);
    if (from && to && from !== to) setSportAsk({ from: getSportLabelByKey(from), to: getSportLabelByKey(to) });
    else settle(api.submit());
  }

  useEffect(() => {
    const unlock = lockBody(document.body);
    // 裁切器開著時回傳 false，避免返回鍵關掉整張表單；送出中同樣不關。
    const releaseBack = pushOverlay(() => {
      if (cropperOpenRef.current) return false;
      return closeIfIdle();
    });
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 裁切器與改運動確認框自己處理 Esc，表單不攔截。
      if (cropperOpenRef.current || sportAskRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      closeIfIdle();
    };
    document.addEventListener('keydown', handleKey, true);
    closeButton.current?.focus();
    return () => {
      releaseBack();
      unlock();
      document.removeEventListener('keydown', handleKey, true);
    };
  }, []);

  const requiredMark = (): JSX.Element => (
    <span class="required">{lt('*必填', '*必填')}</span>
  );

  function renderPreview(
    preview: { platform: string; label: string } | null,
  ): JSX.Element {
    if (!preview) {
      return <span class="ce-social-link-empty">{lt('待判斷', '待判斷')}</span>;
    }
    return (
      <>
        <PlatformGlyph platform={preview.platform} />
        <span>{preview.label}</span>
      </>
    );
  }

  return createPortal(
    <div class="legacy-ui">
      <div class="modal-overlay open" aria-hidden="true" />
      <div
        class="modal open"
        id="create-team-modal"
        data-no-backdrop-close="1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ct-team-modal-title"
      >
        <div class="modal-header">
          <h3 id="ct-team-modal-title">{lt(api.title, api.title)}</h3>
          <button
            ref={closeButton}
            type="button"
            class="modal-close"
            aria-label={lt('關閉', '關閉')}
            onClick={() => {
              closeIfIdle();
            }}
          >
            ✕
          </button>
        </div>
        <div class="modal-body">
          <div class="ce-form">
            {/* 站長 12-22：隊徽（方形）與封面（橫幅）分開上傳；取代一張原圖裁兩次。 */}
            <ImageField
              id="ct-team-crest"
              label={lt('俱樂部隊徽', '俱樂部隊徽')}
              uploadText={lt('上傳隊徽', '上傳隊徽')}
              url={api.image.crestUrl}
              square
              onPick={(file) => settle(api.image.pickFile('avatar', file))}
            />
            <ImageField
              id="ct-team-image"
              label={lt('俱樂部封面', '俱樂部封面')}
              uploadText={lt('上傳封面', '上傳封面')}
              url={api.image.coverUrl}
              onPick={(file) => settle(api.image.pickFile('cover', file))}
            />

            <div class="ce-row" id="ct-team-type-settings">
              <label>{lt('俱樂部標籤', '俱樂部標籤')}</label>
              <div
                class="ct-type-tag-group"
                id="ct-team-type-tags"
                role="radiogroup"
                aria-label={lt('俱樂部標籤', '俱樂部標籤')}
              >
                {api.categoryOptions.map((option) => {
                  const active = api.values.type === option.key;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      class={`ct-type-tag-btn ct-type-tag-${option.key}${active ? ' active' : ''}`}
                      data-team-type-option={option.key}
                      aria-pressed={active ? 'true' : 'false'}
                      onClick={() => api.setValue('type', option.key)}
                    >
                      <span>{lt(option.label, option.label)}</span>
                      <small>{lt(option.description, option.description)}</small>
                    </button>
                  );
                })}
              </div>
              <div class="ct-type-tag-hint" id="ct-team-type-hint">
                {lt(api.categoryHint, api.categoryHint)}
              </div>
            </div>

            {api.showEduSettings ? (
              <div class="ce-row" id="ct-edu-settings">
                <label for="ct-edu-accepting">{lt('學員招募狀態', '學員招募狀態')}</label>
                <div class="ct-edu-toggle-wrap">
                  <div class="ct-edu-toggle-row">
                    <span class="ct-edu-toggle-label">{lt('接受新學員報名', '接受新學員報名')}</span>
                    <label class="toggle-switch" style="margin:0;transform:scale(.85)">
                      <input
                        type="checkbox"
                        id="ct-edu-accepting"
                        checked={api.values.eduAccepting}
                        onChange={(event) => {
                          api.setValue('eduAccepting', event.currentTarget.checked);
                        }}
                      />
                      <span class="toggle-slider"></span>
                    </label>
                  </div>
                  <div class="ct-edu-toggle-hint">
                    {lt(
                      '開啟後新學員可透過俱樂部頁面申請加入，關閉後將暫停招收新學員，已報名學員不受影響。',
                      '開啟後新學員可透過俱樂部頁面申請加入，關閉後將暫停招收新學員，已報名學員不受影響。',
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            <div class="ce-row">
              <label for="ct-team-sport-tag">
                運動類型 {requiredMark()}
              </label>
              <select
                id="ct-team-sport-tag"
                aria-required="true"
                style="width:100%;padding:.45rem .6rem;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);color:var(--text-primary)"
                value={api.values.sportTag}
                onChange={(event) => api.setValue('sportTag', event.currentTarget.value)}
              >
                {api.sportOptions.map((option) => (
                  <option key={option.key || 'unset'} value={option.key}>
                    {lt(option.label, option.label)}
                  </option>
                ))}
              </select>
            </div>

            <div class="ce-row">
              <label for="ct-team-name">
                俱樂部名稱（最多 15 字） {requiredMark()}
              </label>
              <input
                type="text"
                id="ct-team-name"
                aria-required="true"
                maxLength={15}
                placeholder={lt('例：雷霆隊', '例：雷霆隊')}
                value={api.values.name}
                onInput={(event) => api.setValue('name', event.currentTarget.value)}
                onFocus={api.mode === 'edit' ? warmTextCheck : undefined}
                {...heldFieldAttrs(api.heldText, 'name', 'ct-team-name')}
              />
              {api.heldText?.field === 'name' && <api.heldText.hold.Note id="ct-team-name-held" code={api.heldText.hold.code} />}
            </div>

            <div class="ce-row">
              <label for="ct-team-name-en">{lt('英文名稱', '英文名稱')}</label>
              <input
                type="text"
                id="ct-team-name-en"
                placeholder={lt('例：Thunder FC', '例：Thunder FC')}
                value={api.values.nameEn}
                onInput={(event) => api.setValue('nameEn', event.currentTarget.value)}
                onFocus={api.mode === 'edit' ? warmTextCheck : undefined}
                {...heldFieldAttrs(api.heldText, 'nameEn', 'ct-team-name-en')}
              />
              {api.heldText?.field === 'nameEn' && <api.heldText.hold.Note id="ct-team-name-en-held" code={api.heldText.hold.code} />}
            </div>

            <div class="ce-row" style="display:flex;gap:.5rem">
              <div style="flex:1">
                <label for="ct-team-nationality">{lt('國籍', '國籍')}</label>
                <input
                  type="text"
                  id="ct-team-nationality"
                  maxLength={20}
                  placeholder={lt('例：台灣', '例：台灣')}
                  value={api.values.nationality}
                  onInput={(event) => api.setValue('nationality', event.currentTarget.value)}
                />
              </div>
              <div style="flex:1;position:relative">
                <label for="ct-team-region">
                  地區 {requiredMark()}
                </label>
                <input
                  type="text"
                  id="ct-team-region"
                  aria-required="true"
                  maxLength={20}
                  placeholder={lt('輸入或選擇縣市', '輸入或選擇縣市')}
                  autocomplete="off"
                  value={api.values.region}
                  onFocus={() => api.region.onFocus()}
                  onInput={(event) => api.region.onInput(event.currentTarget.value)}
                  onBlur={() => api.region.onBlur()}
                />
                <div
                  id="ct-team-region-suggest"
                  class={`team-user-suggest${api.region.open && api.region.suggestions.length > 0 ? ' show' : ''}`}
                >
                  {api.region.open ? api.region.suggestions.map((name) => (
                    <button
                      key={name}
                      type="button"
                      class="team-user-suggest-item"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        api.region.pick(name);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        api.region.pick(name);
                      }}
                    >
                      {name}
                    </button>
                  )) : null}
                </div>
              </div>
            </div>

            <div class="ce-row">
              <label for="ct-team-founded">{lt('創立年份', '創立年份')}</label>
              <input
                type="number"
                id="ct-team-founded"
                min={1900}
                max={2099}
                placeholder={lt('例：2024', '例：2024')}
                value={api.values.founded}
                onInput={(event) => api.setValue('founded', event.currentTarget.value)}
              />
            </div>

            <div class="ce-row" id="ct-captain-row" style="position:relative">
              <label>
                俱樂部主席 {requiredMark()}
              </label>
              <div
                id="ct-captain-display"
                style="font-size:.85rem;font-weight:600;color:var(--text-primary);padding:.3rem 0"
              >
                <CaptainLine text={api.captain.displayText} />
              </div>
              <div
                id="ct-captain-locked"
                style={api.captain.lockedText
                  ? 'font-size:.8rem;color:var(--text-muted);padding:.3rem 0'
                  : 'display:none'}
              >
                {api.captain.lockedText
                  ? lt(api.captain.lockedText, api.captain.lockedText)
                  : null}
              </div>
            </div>

            {/* C-D1：一般用戶建立時後端寫 leaders:[]、主席＝本人，主席列已顯示本人，不再另列「經理」。 */}
            {api.leaders.allowed === false ? null : (
            <div class="ce-row" id="ct-leader-row" style="position:relative">
              <label for="ct-leader-search">
                俱樂部經理 {requiredMark()}
              </label>
              <StaffTags
                id="ct-leaders-tags"
                tags={api.leaders.tags}
                onRemove={(key) => api.leaders.remove(key)}
                style="display:flex;flex-wrap:wrap;gap:.3rem;margin-bottom:.4rem"
              />
              <div id="ct-leader-add-section">
                <div
                  class="ct-leader-hint"
                  style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem"
                >
                  {/* 12-07 俱樂部統一（Opus 審查 F-1、顧問 §3.1393）：不再寫「可複數」；非管理員一次只能新增一位。 */}
                  {api.staffOneAtATime ? t('clubs.form.leaderHintOne') : t('clubs.form.leaderHint')}
                </div>
                <input
                  type="text"
                  id="ct-leader-search"
                  placeholder={api.staffHint ?? lt('搜尋用戶...', '搜尋用戶...')}
                  autocomplete="off"
                  onFocus={() => api.leaders.picker.onFocus?.()}
                  value={api.leaders.picker.query}
                  onInput={(event) => api.leaders.picker.setQuery(event.currentTarget.value)}
                />
                <UserSuggest
                  id="ct-leader-suggest"
                  note={api.leaders.picker.query.trim() ? api.staffTruncatedNote : ''}
                  users={api.leaders.picker.suggestions}
                  onPick={(uid) => settle(api.leaders.add(uid))}
                />
              </div>
            </div>
            )}

            <div class="ce-row">
              <label for="ct-team-contact">{lt('聯繫方式', '聯繫方式')}</label>
              <input
                type="text"
                id="ct-team-contact"
                maxLength={100}
                placeholder={lt('例：LINE ID、電話、Email', '例：LINE ID、電話、Email')}
                value={api.values.contact}
                onInput={(event) => api.setValue('contact', event.currentTarget.value)}
              />
            </div>

            <div class="ce-row ce-value-item ce-social-links-row">
              <div class="ce-label-row">
                <label for="ct-contact-links-enabled">{lt('社群聯繫按鈕', '社群聯繫按鈕')}</label>
              </div>
              <div class="ce-toggle-control">
                <label class="toggle-switch" style="margin:0">
                  <input
                    type="checkbox"
                    id="ct-contact-links-enabled"
                    checked={api.values.contactLinksEnabled}
                    onChange={(event) => {
                      api.contactLinks.setEnabled(event.currentTarget.checked);
                    }}
                  />
                  <span class="toggle-slider"></span>
                </label>
                <span class="ce-toggle-status" id="ct-contact-links-label">
                  {api.values.contactLinksEnabled ? lt('開啟', '開啟') : lt('關閉', '關閉')}
                </span>
              </div>
              <div
                class="ce-social-links-options"
                id="ct-contact-links-options"
                style={api.values.contactLinksEnabled ? undefined : 'display:none'}
              >
                <div class="ce-social-links-list" id="ct-contact-links-list">
                  {api.contactLinks.drafts.map((draft, index) => (
                    <div class="ce-social-link-row" data-index={index} key={index}>
                      <input
                        type="url"
                        class="ce-social-link-input"
                        aria-label={`${lt('連結', '連結')} ${index + 1}`}
                        value={draft}
                        onInput={(event) => {
                          api.contactLinks.setDraft(index, event.currentTarget.value);
                        }}
                      />
                      <span class="ce-social-link-preview">
                        {renderPreview(api.contactLinks.previews[index] ?? null)}
                      </span>
                      <button
                        type="button"
                        class="ce-social-link-remove"
                        disabled={api.contactLinks.drafts.length <= 1}
                        onClick={() => {
                          if (api.contactLinks.drafts.length <= 1) return;
                          api.contactLinks.remove(index);
                        }}
                      >
                        {lt('移除', '移除')}
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  class="ce-social-links-add"
                  id="ct-contact-links-add"
                  disabled={!api.contactLinks.canAdd}
                  onClick={() => {
                    if (!api.contactLinks.canAdd) return;
                    api.contactLinks.add();
                  }}
                >
                  {lt('+ 新增連結', '+ 新增連結')}
                </button>
                <div class="ce-social-links-tip">
                  {lt(
                    '貼上 LINE、Facebook、Instagram、YouTube 等網址，系統會自動辨識並顯示為聯繫按鈕。最多 5 個。',
                    '貼上 LINE、Facebook、Instagram、YouTube 等網址，系統會自動辨識並顯示為聯繫按鈕。最多 5 個。',
                  )}
                </div>
              </div>
            </div>

            {/* T-090d：不能指派教練時不給搜尋；沒有既有教練就整區不顯示（一般用戶建立＝無教練區）。 */}
            {api.coaches.allowed || api.coaches.tags.length > 0 ? (
              <div class="ce-row" id="ct-coach-row" style="position:relative">
                <label for={api.coaches.allowed ? 'ct-coach-search' : undefined}>
                  {lt('教練（可多位）', '教練（可多位）')}
                </label>
                {api.coaches.allowed ? (
                  <>
                    <input
                      type="text"
                      id="ct-coach-search"
                      placeholder={api.staffHint ?? lt('搜尋用戶...', '搜尋用戶...')}
                      autocomplete="off"
                      onFocus={() => api.coaches.picker.onFocus?.()}
                      value={api.coaches.picker.query}
                      onInput={(event) => api.coaches.picker.setQuery(event.currentTarget.value)}
                    />
                    <UserSuggest
                      id="ct-coach-suggest"
                      note={api.coaches.picker.query.trim() ? api.staffTruncatedNote : ''}
                      users={api.coaches.picker.suggestions}
                      onPick={(uid) => settle(api.coaches.add(uid))}
                    />
                  </>
                ) : null}
                <StaffTags
                  id="ct-coach-tags"
                  tags={api.coaches.tags}
                  onRemove={(key) => api.coaches.remove(key)}
                  readOnly={!api.coaches.allowed}
                />
              </div>
            ) : null}

            <div class="ce-row">
              <label for="ct-team-bio">{lt('俱樂部簡介', '俱樂部簡介')}</label>
              <textarea
                id="ct-team-bio"
                maxLength={500}
                rows={3}
                placeholder={lt('簡短介紹俱樂部（最多 500 字）', '簡短介紹俱樂部（最多 500 字）')}
                value={api.values.bio}
                onInput={(event) => api.setValue('bio', event.currentTarget.value)}
                onFocus={api.mode === 'edit' ? warmTextCheck : undefined}
                {...heldFieldAttrs(api.heldText, 'bio', 'ct-team-bio')}
              />
              {api.heldText?.field === 'bio' && <api.heldText.hold.Note id="ct-team-bio-held" code={api.heldText.hold.code} />}
            </div>
          </div>
        </div>
        <div class="modal-actions">
          <button
            type="button"
            class="outline-btn"
            onClick={() => {
              closeIfIdle();
            }}
          >
            {lt('取消', '取消')}
          </button>
          <ActionRingButton
            control={api.submitRing ?? idleRing}
            busyLabel={lt(api.busyLabel, api.busyLabel)}
            type="button"
            class="primary-btn"
            id="ct-team-save-btn"
            disabled={api.busy || !api.canSubmit}
            style={api.busy || !api.canSubmit ? 'opacity:.72;cursor:not-allowed' : undefined}
            onClick={() => {
              if (api.busy || !api.canSubmit) return;
              save();
            }}
          >
            {api.busy ? lt(api.busyLabel, api.busyLabel) : lt(api.submitLabel, api.submitLabel)}
          </ActionRingButton>
        </div>
      </div>
      {api.image.cropper}
      {sportAsk ? (
        <SportChangeConfirmDialog
          from={sportAsk.from}
          to={sportAsk.to}
          onCancel={() => setSportAsk(null)}
          onConfirm={() => {
            setSportAsk(null);
            settle(api.submit());
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}
