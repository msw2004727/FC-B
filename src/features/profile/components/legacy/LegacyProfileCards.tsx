import type { JSX } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { lt, useT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { appConfirm } from '@/ui/AppConfirm';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { useSportPrefsEnabled } from '@/features/sport-prefs/data';
import { saveSportPrefs, SportPrefsCallError } from '@/features/sport-prefs/callables';
import { FavSportTags } from '@/features/sport-prefs/ProfileBits';
import { sportText } from '@/features/events/data/sport-name';
import { useSportPrefsT } from '@/features/sport-prefs/i18n';
import { ACCOUNT_DELETION_PATH, DeletionEntry } from '@/features/account-deletion/entry';
import type { UserProfile } from '../../data/profile-model';
import { updateProfileFields } from '../../data/profile-writes';
import { stringValue } from '../../ui/shared';
import {
  TW_REGIONS,
  calcAgeFromBirthday,
  formatCreatedAt,
  getUserTeamEntries,
  regionSelectOptions,
} from './profile-legacy-helpers';
import { ProfileInfoButton } from './ProfileInfoButton';

const SportPrefsModal = lazy(() => import('@/features/sport-prefs/SportPrefsModal'));

function daysInMonth(year: string, month: string): number {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < 1 || !Number.isInteger(m) || m < 1 || m > 12) return 31;
  return new Date(y, m, 0).getDate();
}

/** 所屬俱樂部卡預設只列前幾個，其餘按「顯示全部」展開（P2 兩張卡）。 */
export const PROFILE_CLUBS_PREVIEW = 4;
/** 俱樂部首字圖示依序輪用的色調（對應 profile.css `.pfi-logo[data-tone]`，只用既有色票變數）。 */
const CLUB_TONES = 4;

/** 取名稱第一個字（避開 emoji 等代理對被切半）。 */
function firstGlyph(name: string): string {
  return Array.from(name.trim())[0] ?? '?';
}

export function LegacyProfileInfoCard({
  uid,
  profile,
  onSaved,
  embedded = false,
}: {
  uid: string;
  profile: UserProfile;
  onSaved: (patch: Record<string, unknown>) => void;
  /** 11-06 改版：放進個人頁圖示列的展開區時只渲染內容（外殼由 ProfileQuickBar 負責）。 */
  embedded?: boolean;
}): JSX.Element {
  const location = useLocation();
  const t = useT();
  const [openState, setOpen] = useState(false);
  const open = embedded || openState;
  const [editing, setEditing] = useState(false);
  const [showAllClubs, setShowAllClubs] = useState(false);
  const [pending, setPending] = useState(false);

  const [gender, setGender] = useState('');
  const [bdY, setBdY] = useState('');
  const [bdM, setBdM] = useState('');
  const [bdD, setBdD] = useState('');
  const [region, setRegion] = useState('');
  const [phone, setPhone] = useState('');

  // U-041：避免連按兩次呼叫 updateProfileFields。
  const pendingRef = useRef(false);
  // 「儲存」進度環：地區檢查通過才轉，成功打勾後才收起編輯。
  const saveRing = useActionRingControl();

  const favOn = useSportPrefsEnabled() === true;
  const st = useSportPrefsT();
  const [prefsOpen, setPrefsOpen] = useState(false);
  const favTags: string[] = Array.isArray(profile['favSports']) ? (profile['favSports'] as string[]).filter((x) => typeof x === 'string') : [];
  const legacySports = stringValue(profile['sports']);
  const favAliveRef = useRef(true);
  useEffect(() => () => { favAliveRef.current = false; }, []);
  async function removeFav(key: string): Promise<void> {
    const ok = await appConfirm(st('removeConfirm', { name: sportText(key) }), { okText: st('removeOk'), danger: true });
    if (!ok) return;
    try {
      const r = await saveSportPrefs({ removeSport: key });
      if (!favAliveRef.current) return;
      onSaved({ favSports: r.favSports, newEventNotify: r.newEventNotify });
    } catch (err) {
      if (!favAliveRef.current) return;
      const code = err instanceof SportPrefsCallError ? err.code : 'internal';
      toast.show({ message: code === 'resource-exhausted' ? st('limit') : st('saveFailed'), tone: 'error' });
    }
  }

  const currentYear = new Date().getFullYear();
  const teams = getUserTeamEntries(profile);
  const joinDateText = formatCreatedAt(profile['createdAt']);
  // formatCreatedAt 沿用 A 的「-」表示沒有日期；P2 顯示模式改成「未設定」（編輯模式照舊）。
  const joinDateShown = joinDateText === '-' ? '' : joinDateText;
  const birthdayText = stringValue(profile['birthday']);
  const age = calcAgeFromBirthday(birthdayText);
  const shownTeams = showAllClubs ? teams : teams.slice(0, PROFILE_CLUBS_PREVIEW);

  function startEdit(): void {
    setGender(stringValue(profile['gender']));
    const rawBd = stringValue(profile['birthday']);
    const parts = rawBd.split(/[-/]/);
    setBdY(parts[0] ?? '');
    setBdM(parts[1] ? String(Number(parts[1])) : '');
    setBdD(parts[2] ? String(Number(parts[2])) : '');
    setRegion(stringValue(profile['region']));
    setPhone(stringValue(profile['phone']));
    setEditing(true);
  }

  function cancelEdit(): void {
    setEditing(false);
  }

  async function handleSave(): Promise<void> {
    // U-041：連按保護（pending state 尚未更新前也攔住）。
    if (pendingRef.current || pending) return;
    const regionVal = region.trim();
    const normalizedRegionCheck = regionVal.replace(/臺/g, '台');
    if (regionVal && !TW_REGIONS.includes(normalizedRegionCheck)) {
      toast.show({ message: lt('請從 22 縣市中選擇有效地區'), tone: 'error' });
      return;
    }

    const patch: Record<string, unknown> = {
      gender: gender || null,
      region: regionVal || null,
      phone: phone.trim() || null,
    };
    if (bdY && bdM && bdD) {
      // A `_getBirthdayFromSelects`：YYYY/MM/DD。
      patch['birthday'] = `${bdY}/${bdM.padStart(2, '0')}/${bdD.padStart(2, '0')}`;
    }

    pendingRef.current = true;
    setPending(true);
    saveRing.start();
    try {
      await updateProfileFields(uid, patch);
      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
      if (!(await saveRing.succeed())) return;
      onSaved(patch);
      setEditing(false);
      toast.show({ message: lt('個人資料已更新'), tone: 'success' });
    } catch {
      saveRing.fail();
      toast.show({ message: lt('個人資料更新失敗，請稍後再試'), tone: 'error' });
    } finally {
      saveRing.fail();
      pendingRef.current = false;
      setPending(false);
    }
  }

  /** 顯示值：空值一律淡色「未設定」（P2 取代原本的「-」）；不可信文字一律走 JSX 文字輸出。 */
  const renderValue = (id: string, text: string, cls: string): JSX.Element => (
    <span id={id} class={text ? cls : `${cls} pfi-empty`}>{text || t('profile.dataTab.notSet')}</span>
  );

  // P2 顯示模式的俱樂部列：首字圖示＋名稱，一列一個。
  const renderClubRows = (): JSX.Element => {
    if (teams.length === 0) {
      return <span class="pfi-empty">{t('profile.dataTab.noClubs')}</span>;
    }
    return (
      <>
        {shownTeams.map((team, idx) => {
          const key = team.id || `${team.name}-${idx}`;
          const body = (
            <>
              <span class="pfi-logo" data-tone={String(idx % CLUB_TONES)} aria-hidden="true">
                {firstGlyph(team.name)}
              </span>
              <span class="pfi-club-name">{team.name}</span>
            </>
          );
          // 有俱樂部 ID 才可點（同原本 uc-team-link：導到 /teams/{id}）；沒有 ID 的只顯示名稱。
          return team.id ? (
            <button
              key={key}
              type="button"
              class="pfi-club"
              onClick={() => location.route(`/teams/${encodeURIComponent(team.id)}`)}
            >
              {body}
            </button>
          ) : (
            <div key={key} class="pfi-club">{body}</div>
          );
        })}
      </>
    );
  };

  return (
    <div class={embedded ? 'profile-quick-body' : 'info-card'} id="profile-info-card">
      {embedded ? (
        // P2：顯示模式的說明「?」放在「基本資料」卡標題右側；編輯模式沒有那張卡，仍放頂端。
        editing ? <div class="profile-quick-help"><ProfileInfoButton infoKey="myProfile" /></div> : null
      ) : (
      <div
        class={`info-title profile-collapse-toggle${open ? ' open' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
      >
        <span style="display:flex;align-items:center;gap:.35rem">
          <ProfileInfoButton infoKey="myProfile" />
          <span data-i18n="profile.myProfile">{lt('profile.myProfile', '我的資料')}</span>
        </span>
        <span class="profile-collapse-arrow">▶</span>
      </div>
      )}
      <div class="profile-collapse-content" style={open ? undefined : 'display:none'}>
        <div id="profile-info-display" class="pfi" style={editing ? 'display:none' : undefined}>
          <section class="pfi-card">
            <div class="pfi-hd">
              <span class="pfi-title">{t('profile.dataTab.basic')}</span>
              <span class="pfi-hd-tools">
                {embedded ? <ProfileInfoButton infoKey="myProfile" /> : null}
                <button
                  type="button"
                  class="outline-btn small profile-action-btn"
                  id="profile-edit-btn"
                  data-i18n="編輯"
                  onClick={startEdit}
                >
                  {lt('編輯', '編輯')}
                </button>
              </span>
            </div>
            <div class="pfi-facts">
              <div class="pfi-fact">
                <span class="pfi-fact-lb" data-i18n="profile.gender">{lt('profile.gender', '性別')}</span>
                {renderValue('profile-gender', lt(stringValue(profile['gender'])), 'pfi-fact-v')}
              </div>
              <div class="pfi-fact">
                <span class="pfi-fact-lb">
                  <span data-i18n="profile.birthday">{lt('profile.birthday', '生日')}</span>
                  {age !== null ? <span class="pfi-age"> · {t('profile.dataTab.age', { n: age })}</span> : null}
                </span>
                {renderValue('profile-birthday', birthdayText, 'pfi-fact-v')}
              </div>
              <div class="pfi-fact">
                <span class="pfi-fact-lb" data-i18n="profile.region">{lt('profile.region', '地區')}</span>
                {renderValue('profile-region', lt(stringValue(profile['region'])), 'pfi-fact-v')}
              </div>
            </div>
            <div class={favOn ? 'pfi-kv fav-kv' : 'pfi-kv'}>
              <span data-i18n="profile.sports">{lt('profile.sports', '運動類別')}</span>
              {favOn ? (
                <span class="pfi-kv-v" id="profile-sports"><FavSportTags tags={favTags} legacyText={legacySports} onAdd={() => setPrefsOpen(true)} /></span>
              ) : (
                renderValue('profile-sports', stringValue(profile['sports']), 'pfi-kv-v')
              )}
            </div>
            <div class="pfi-kv">
              <span data-i18n="profile.phone">{lt('profile.phone', '聯繫方式')}</span>
              {renderValue('profile-phone', stringValue(profile['phone']), 'pfi-kv-v')}
            </div>
            <div class="pfi-kv">
              <span data-i18n="profile.joinDate">{lt('profile.joinDate', '加入時間')}</span>
              {renderValue('profile-join-date', joinDateShown, 'pfi-kv-v')}
            </div>
          </section>
          <section class="pfi-card">
            <div class="pfi-hd">
              <span class="pfi-title" data-i18n="profile.team">{lt('profile.team', '所屬俱樂部')}</span>
              {teams.length > 0 ? (
                <span class="pfi-count">{t('profile.dataTab.clubCount', { n: teams.length })}</span>
              ) : null}
            </div>
            <div id="profile-team" class="pfi-clubs">{renderClubRows()}</div>
            {teams.length > PROFILE_CLUBS_PREVIEW ? (
              <button
                type="button"
                class="pfi-more"
                aria-expanded={showAllClubs}
                onClick={() => setShowAllClubs((prev) => !prev)}
              >
                {showAllClubs ? t('profile.dataTab.collapse') : t('profile.dataTab.showAll', { n: teams.length })}
              </button>
            ) : null}
          </section>
          <DeletionEntry pending={profile['accountDeletionPending']} onOpen={() => location.route(ACCOUNT_DELETION_PATH)} />
        </div>

        <div id="profile-info-edit" style={editing ? undefined : 'display:none'}>
          <div class="info-row">
            <span data-i18n="profile.gender">{lt('profile.gender', '性別')}</span>
            <select
              id="profile-edit-gender"
              class="profile-edit-input"
              aria-label={lt('性別')}
              value={gender}
              onChange={(e) => setGender(e.currentTarget.value)}
            >
              <option value="" data-i18n="請選擇">{lt('請選擇', '請選擇')}</option>
              <option value="男" data-i18n="男">{lt('男', '男')}</option>
              <option value="女" data-i18n="女">{lt('女', '女')}</option>
              <option value="其他" data-i18n="其他">{lt('其他', '其他')}</option>
            </select>
          </div>
          <div class="info-row">
            <span data-i18n="profile.birthday">{lt('profile.birthday', '生日')}</span>
            <div style="display:flex;gap:.2rem;flex:1">
              <select
                id="profile-edit-birthday-y"
                class="profile-edit-input"
                style="flex:1.2"
                aria-label={lt('生日年')}
                value={bdY}
                onChange={(e) => {
                  const nextY = e.currentTarget.value;
                  setBdY(nextY);
                  if (Number(bdD) > daysInMonth(nextY, bdM)) setBdD('');
                }}
              >
                <option value="" data-i18n="年">{lt('年', '年')}</option>
                {Array.from({ length: Math.max(0, currentYear - 1899) }, (_, i) => {
                  const y = String(currentYear - i);
                  return <option key={y} value={y}>{y}</option>;
                })}
              </select>
              <select
                id="profile-edit-birthday-m"
                class="profile-edit-input"
                style="flex:1"
                aria-label={lt('生日月')}
                value={bdM}
                onChange={(e) => {
                  const nextM = e.currentTarget.value;
                  setBdM(nextM);
                  if (Number(bdD) > daysInMonth(bdY, nextM)) setBdD('');
                }}
              >
                <option value="" data-i18n="月">{lt('月', '月')}</option>
                {Array.from({ length: 12 }, (_, i) => {
                  const m = String(i + 1);
                  return <option key={m} value={m}>{m}</option>;
                })}
              </select>
              <select
                id="profile-edit-birthday-d"
                class="profile-edit-input"
                style="flex:1"
                aria-label={lt('生日日')}
                value={bdD}
                onChange={(e) => setBdD(e.currentTarget.value)}
              >
                <option value="" data-i18n="日">{lt('日', '日')}</option>
                {Array.from({ length: daysInMonth(bdY, bdM) }, (_, i) => {
                  const d = String(i + 1);
                  return <option key={d} value={d}>{d}</option>;
                })}
              </select>
            </div>
          </div>
          <div class="info-row">
            <span data-i18n="profile.region">{lt('profile.region', '地區')}</span>
            <select
              id="profile-edit-region"
              class="profile-edit-input"
              aria-label={lt('地區')}
              value={region}
              onChange={(e) => setRegion(e.currentTarget.value)}
            >
              <option value="" data-i18n="請選擇">{lt('請選擇', '請選擇')}</option>
              {regionSelectOptions(region).map((name) => (
                <option key={name} value={name}>{lt(name)}</option>
              ))}
            </select>
          </div>
          <div class={favOn ? 'info-row fav-row' : 'info-row'}>
            <span data-i18n="profile.sports">{lt('profile.sports', '運動類別')}</span>
            <span id="profile-sports-display">
              {favOn ? (
                <FavSportTags tags={favTags} legacyText={legacySports} editing onRemove={(k) => { removeFav(k).catch(() => {}); }} onAdd={() => setPrefsOpen(true)} />
              ) : (
                stringValue(profile['sports']) || '-'
              )}
            </span>
          </div>
          <div class="info-row">
            <span data-i18n="profile.phone">{lt('profile.phone', '聯繫方式')}</span>
            <input
              type="tel"
              id="profile-edit-phone"
              class="profile-edit-input"
              aria-label={lt('聯繫方式')}
              placeholder={lt('例：0912-345-678', '例：0912-345-678')}
              data-i18n-placeholder="例：0912-345-678"
              value={phone}
              onInput={(e) => setPhone(e.currentTarget.value)}
            />
          </div>
          <div class="info-row">
            <span data-i18n="profile.joinDate">{lt('profile.joinDate', '加入時間')}</span>
            <span id="profile-join-date-edit">{joinDateText}</span>
          </div>
          <div style="display:flex;gap:.5rem;margin-top:.5rem;justify-content:flex-end">
            <button
              type="button"
              class="outline-btn small profile-action-btn"
              disabled={pending}
              data-i18n="取消"
              onClick={cancelEdit}
            >
              {lt('取消', '取消')}
            </button>
            <ActionRingButton
              control={saveRing}
              busyLabel={lt('儲存中...', '儲存中...')}
              type="button"
              class="primary-btn small profile-action-btn"
              disabled={pending}
              data-i18n="儲存"
              onClick={() => {
                handleSave().catch(() => {});
              }}
            >
              {pending ? lt('儲存中...', '儲存中...') : lt('儲存', '儲存')}
            </ActionRingButton>
          </div>
        </div>
      </div>
      {prefsOpen && (
        <Suspense fallback={null}>
          <SportPrefsModal uid={uid} owned={favTags} onClose={() => setPrefsOpen(false)} onSaved={(r) => onSaved({ favSports: r.favSports, newEventNotify: r.newEventNotify })} />
        </Suspense>
      )}
    </div>
  );
}
