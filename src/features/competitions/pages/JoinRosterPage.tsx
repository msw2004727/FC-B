// 自己登錄。成年可填暱稱；組別 requireRealName 時成年也要填真名（不公開）。
// 未成年填真名，公開名由遮字即時算出，不送 publicName。
// 生日還沒載入前只顯示載入中，不先畫成年欄位。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { PageSpinner } from '@/ui/PageSpinner';
import { rosterFormBlock } from '../access';
import { liveCpActions } from '../actions';
import { maskedPublicName, nicknameShapeOk, rosterRoleOf } from '../data/names';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { isMinorAt } from '../format';
import { LiveBoundary } from '../live';
import { isClubMemberByKeys, loadClubMemberKeys, useClubMemberKeys } from '../club-member-keys';
import { loadMyRosterProfile, type MyRosterProfile } from '../rep-clubs';
import { buildJoinInput, type PositionChoice } from '../payload';
import { CpError, CpLoadFailed, errorOf, loadFailOf, reasonText, RosterBlocked } from '../ui/feedback';
import { POSITION_TEXT_MAX, PositionField } from '../ui/fields';
import { RosterNameTags } from '../ui/roster-name-tags';
import { CpCard, CpFrame, CpI18nPending } from '../ui/shell';
import { EntryTitle } from '../ui/entry-name';
import { useCoachManager } from '../coach-manage';
import { liveEntryUnits } from '../data/entry-units';
import { jerseyInputOf } from '../data/jersey';
import { loadClubJersey } from '../data/club-jersey';
import { emit } from '@/core/events';

async function loadHead(env: CpInjectedEnv, cid: string): Promise<CpBundle> {
  const [competition, divisions, entries] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    env.repo.listEntries(cid),
  ]);
  return { competition, divisions, entries, roster: [], privates: [], staff: null };
}

const LOGIN_STALL_MS = 8000;

function codePoints(value: string): number {
  return [...value].length;
}

function JoinView({ env, cid, enId }: { env: CpInjectedEnv; cid: string; enId: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  // 三個出口（成功、返回、取消）都回上一頁；直開網址時才導到名單頁。原本 route() 再推一筆名單頁，
  // 名單頁的「<」（history.back）又回到這裡，形成循環（11-20 模擬器預演；取代 route(名單頁)）。
  const backToRoster = useGoBack(`/competitions/${cid}/entries/${enId}`);
  const prefill = env.preview?.prefillForm === true;
  const forcedMinor = env.preview?.selfMinor === true;
  // 預覽與 harness 不打個人資料。正式頁要等生日回來才決定成年或未成年欄位。
  const waitBirthday = env.preview == null && !!env.actor.uid;
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  const [number, setNumber] = useState(prefill ? '14' : '');
  // 背號欄沒動過就不送 number 鍵，由伺服器帶入俱樂部背號（設計書 6.3）；預覽預填視為動過。
  const [numberDirty, setNumberDirty] = useState(prefill);
  const [clubJersey, setClubJersey] = useState<number | null>(null);
  const [position, setPosition] = useState<PositionChoice>(prefill ? 'FW' : 'none');
  const [positionText, setPositionText] = useState('');
  const [nickname, setNickname] = useState(prefill && !forcedMinor ? '阿範' : '');
  const [realName, setRealName] = useState(prefill && forcedMinor ? '歐陽小明' : '');
  const [guardian, setGuardian] = useState(forcedMinor && prefill);
  const [privacy, setPrivacy] = useState(forcedMinor && prefill);
  const [profileBirthday, setProfileBirthday] = useState<string | null>(null);
  const [myProfile, setMyProfile] = useState<MyRosterProfile | null>(null);
  const [birthdayReady, setBirthdayReady] = useState(!waitBirthday);
  // 暱稱預設帶 LINE 暱稱，只有使用者動過才送。預覽 prefill 時視為已改成「阿範」。
  const [nickDirty, setNickDirty] = useState(prefill && !forcedMinor);
  // field：前端檢查擋下時是哪一欄（文案盤點 B14），錯誤畫在那一欄；伺服器錯誤沒有 field，畫在底下。
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown>; field?: 'number' | 'realName' | 'nickname' } | null>(null);
  const [busy, setBusy] = useState(false);
  // 分享連結開進來還沒登入：照「我的」頁（LegacyUserCard）發 auth:login-request（auto），由 App 統一導去 LINE 登入並回跳這一頁。
  // 登入狀態還在確認時不發；只發一次（App 端另有進行中與抑制判斷）。
  const loginRequested = useRef(false);
  useEffect(() => {
    if (env.preview != null || env.actor.uid || env.actor.authPending || loginRequested.current) return;
    loginRequested.current = true;
    emit('auth:login-request', { auto: true });
  }, [env.preview, env.actor.uid, env.actor.authPending]);
  // 自動登入請求可能被 App 抑制（剛登出、接手失敗過）而一直轉圈：未登入超過 8 秒就給一顆手動「登入」鈕（不帶 auto）。
  const [loginStalled, setLoginStalled] = useState(false);
  const waitingLogin = env.preview == null && !env.actor.uid && !env.actor.authPending;
  useEffect(() => {
    if (!waitingLogin) {
      setLoginStalled(false);
      return;
    }
    const timer = setTimeout(() => setLoginStalled(true), LOGIN_STALL_MS);
    return () => clearTimeout(timer);
  }, [waitingLogin]);
  // 成員雙鍵（顧問 §3.846）：hook 要在提早 return 之前叫。
  const clubKeys = useClubMemberKeys(env.actor, bundle?.entries.find((row) => row.id === enId)?.teamId ?? '', env.clubKeys);
  // 報這隊的教練也能登錄（後端 joinRoster 的 manager：canManageEntry）。
  const coach = useCoachManager(env, cid, bundle?.entries.find((row) => row.id === enId));
  // 俱樂部背號提示：讀不到就不提示（只是提示，實際由伺服器帶入）。
  const jerseyTeamId = bundle?.entries.find((row) => row.id === enId)?.teamId ?? '';
  useEffect(() => {
    const read = env.clubJersey;
    const uid = env.actor.uid;
    if (!read || !uid || !jerseyTeamId) return;
    let alive = true;
    void read(uid, jerseyTeamId).then(
      (n) => { if (alive) setClubJersey(n); },
      () => { if (alive) setClubJersey(null); },
    );
    return () => { alive = false; };
  }, [env.clubJersey, env.actor.uid, jerseyTeamId]);

  useEffect(() => {
    if (env.bundle) return;
    let alive = true;
    void loadHead(env, cid).then((next) => {
      if (!alive) return;
      setBundle(next);
      setPhase(next.competition ? 'ready' : 'error');
    }).catch((err: unknown) => {
      if (alive) setPhase(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.bundle]);

  useEffect(() => {
    if (!waitBirthday || !env.actor.uid) return;
    let alive = true;
    void loadMyRosterProfile(env.actor.uid).then((p) => {
      if (!alive) return;
      setProfileBirthday(p.birthday);
      setMyProfile(p);
      setBirthdayReady(true);
    }).catch(() => {
      if (!alive) return;
      setProfileBirthday(null);
      setBirthdayReady(true);
    });
    return () => {
      alive = false;
    };
  }, [env.actor.uid, waitBirthday]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;

  // 還沒登入：等 App 導去 LINE 登入（上面的 effect），這裡只轉圈，不閃表單或錯誤。
  if (env.preview == null && !env.actor.uid) {
    return (
      <div class="cps-root">
        <PageSpinner />
        {loginStalled ? (
          <div class="cps-actions">
            <Button variant="primary" onClick={() => emit('auth:login-request', {})}>{ct('createLogin')}</Button>
          </div>
        ) : null}
      </div>
    );
  }

  const entry = bundle?.entries.find((row) => row.id === enId) ?? null;
  const division = bundle?.divisions.find((row) => row.dvId === entry?.dvId);
  const competition = bundle?.competition ?? null;
  const now = env.now ?? Date.now();
  const basis = competition?.ageBasisAt ?? competition?.firstMatchAt ?? now;
  // 組別沒有年齡限制時，不進未成年流程（不勾監護同意、不顯示遮字說明）；讀不到組別視為有限制
  const ageLimited = !division || division.minAge != null || division.maxAge != null;
  const minor = ageLimited && (forcedMinor || (profileBirthday != null && isMinorAt(profileBirthday, basis) === true));
  const masked = maskedPublicName(realName);
  const lineName = env.preview ? (env.actor.displayName ?? '') : (myProfile?.lineDisplayName ?? myProfile?.displayName ?? env.actor.displayName ?? '');
  const trimmedNick = nickname.trim();
  const effectiveNick = nickDirty && trimmedNick !== lineName ? nickname : '';
  const ackKey = !minor && effectiveNick.trim()
    ? 'ackNickname'
    : !minor
      ? 'ackDisplayName'
      : 'ackMasked';

  const fieldError = (field: 'number' | 'realName' | 'nickname'): string | undefined => {
    if (error?.field !== field) return undefined;
    return field === 'number' && error.reason === 'FIELD_RANGE' ? ct('jerseyRange') : reasonText(ct, error.reason, error.params);
  };

  async function submit(): Promise<void> {
    // 沒動過＝不送鍵（伺服器帶入俱樂部背號）；動過：空白＝null、0～999＝自填。
    const parsed = numberDirty ? jerseyInputOf(number) : undefined;
    if (parsed === 'bad') {
      setError({ reason: 'FIELD_RANGE', field: 'number' });
      return;
    }
    // 暱稱有動過又打了不合形狀（括號、換行）：本地擋下，不送後端。
    if (nickDirty && trimmedNick && !nicknameShapeOk(trimmedNick)) {
      setError({ reason: 'FIELD_FORMAT', field: 'nickname' });
      return;
    }
    const customLen = codePoints(positionText.trim());
    if (position === 'custom' && (customLen < 1 || customLen > POSITION_TEXT_MAX)) {
      setError({ reason: 'FIELD_LENGTH', params: { min: 1, max: POSITION_TEXT_MAX } });
      return;
    }
    const needRealName = minor || division?.requireRealName === true;
    if (needRealName && !realName.trim()) {
      setError({ reason: 'REAL_NAME_REQUIRED', field: 'realName' });
      return;
    }
    if (minor && !guardian) {
      setError({ reason: 'GUARDIAN_CONSENT_REQUIRED' });
      return;
    }
    if (!privacy) {
      setError({ reason: 'PRIVACY_ACK_REQUIRED' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await env.actions.joinRoster(buildJoinInput({
        cid,
        enId,
        number: parsed,
        position,
        positionText,
        minor,
        nickname: effectiveNick,
        // 組別不要求真名時不送。公開名仍是暱稱或主站顯示名。
        realName: needRealName ? realName : '',
        guardianConsent: guardian,
      }));
      backToRoster();
    } catch (err) {
      const info = errorOf(err);
      setError(info.reason === 'FIELD_RANGE' && info.params.field === 'number' ? { ...info, field: 'number' } : info);
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  if (!competition || phase === 'error' || phase === 'hidden') {
    return <CpLoadFailed title={ct('joinTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }

  // 代表清單還沒回來時，空陣列不代表「不是成員」。
  if (env.actor.repClubsPending === true) return <div class="cps-root"><PageSpinner /></div>;

  if (coach.pending) return <div class="cps-root"><PageSpinner /></div>;
  const isRep = env.actor.repClubs.some((club) => club.id === entry?.teamId) || coach.mine;
  // 雙鍵還在換算時，「不是成員」還不能下結論（代表不必等）。
  if (!isRep && clubKeys.pending) return <div class="cps-root"><PageSpinner /></div>;
  const isMember = isClubMemberByKeys(env.actor.memberClubIds, entry?.teamId ?? '', clubKeys.keys);
  // 俱樂部文件讀不到：不能下「不是成員」的結論，顯示讀取失敗與重試（TEAMID 審查 P3-2）。
  if (!isRep && !isMember && clubKeys.failed) {
    return <CpLoadFailed title={ct('joinTitle')} fail="error" onRetry={clubKeys.retry} />;
  }
  const block = rosterFormBlock({
    kind: 'self',
    // 後端 joinRoster 接受成員或代表。代表也可以自己登錄。
    isMember: isMember || isRep,
    isRep,
    status: entry?.status ?? null,
    locked: competition.rostersLockedAt != null,
    started: now >= competition.firstMatchAt,
  });
  if (block) return <RosterBlocked reason={block} cid={cid} enId={enId} />;
  if (!birthdayReady) return <div class="cps-root"><PageSpinner /></div>;
  if (!env.preview && (profileBirthday == null || isMinorAt(profileBirthday, basis) == null)) {
    return <RosterBlocked reason="BIRTHDAY_REQUIRED" cid={cid} enId={enId} />;
  }

  return (
    <CpFrame title={ct('joinTitle')} context={competition.name} onBack={backToRoster}>
      {/* 新外觀卡 3-2：隊伍卡縮成一列（隊名可縮並省略、組別賽制不換行） */}
      <CpCard class="cp3-jteam">
        <h2 class="cps-title">{entry ? <EntryTitle name={entry.name} subgroupName={entry.subgroupName} /> : ''}</h2>
        {division ? <p class="cps-sub">{division.name}　{ct('formatN', { n: division.playersOnField })}</p> : null}
      </CpCard>
      <CpCard>
        <div class="cps-fields cp3-jform">
          <div class="cps-grid2">
            <Input
              label={ct('number')}
              type="number"
              value={number}
              min={0}
              max={999}
              placeholder={!numberDirty && clubJersey != null ? String(clubJersey) : undefined}
              hint={!numberDirty && clubJersey != null ? ct('clubJerseyHint', { n: clubJersey }) : undefined}
              error={fieldError('number')}
              onValueChange={(v) => { setNumber(v); setNumberDirty(true); }}
            />
            <div />
          </div>
          <PositionField value={position} text={positionText} onChange={(next, text) => { setPosition(next); setPositionText(text); }} />
          {minor ? (
            <>
              <Input label={ct('realName')} required value={realName} maxLength={40} error={fieldError('realName')} onValueChange={setRealName} />
              {masked ? <p class="cps-sub cp3-pubname" data-public-name>{ct('maskedPreview', { name: masked })}</p> : null}
              <p class="cps-privacy cps-pre">{ct('minorPublic')}{'\n'}{ct('minorRealName')}</p>
              <Checkbox label={ct('guardianConsent')} checked={guardian} onCheckedChange={setGuardian} />
            </>
          ) : (
            <>
              {division?.requireRealName ? (
                <div>
                  <Input label={ct('realName')} required value={realName} maxLength={40} error={fieldError('realName')} onValueChange={setRealName} />
                  <p class="cps-cap cp3-cap">{ct('minorRealName')}</p>
                </div>
              ) : null}
              <div>
                <Input
                  label={ct('nickname')}
                  value={nickDirty ? nickname : lineName}
                  placeholder={lineName}
                  maxLength={20}
                  error={error?.field === 'nickname' ? ct('nicknameShape') : undefined}
                  onValueChange={(v) => { setNickname(v); setNickDirty(true); }}
                />
                {lineName ? (
                  <div class="cps-sub cpn-preview">
                    {ct('publicShown')}
                    <RosterNameTags row={{
                      displayName: lineName,
                      originalName: lineName || null,
                      nickname: nickDirty && nickname.trim() && nickname.trim() !== lineName ? nickname.trim() : null,
                      role: myProfile ? rosterRoleOf(myProfile.role, myProfile.stealth) : 'user',
                    }} />
                  </div>
                ) : null}
              </div>
            </>
          )}
          <Checkbox label={ct(ackKey)} checked={privacy} onCheckedChange={setPrivacy} />
          {error && !error.field ? <CpError reason={error.reason} params={error.params} /> : null}
        </div>
      </CpCard>
      <div class="cps-actions cp3-jact">
        <Button variant="secondary" onClick={backToRoster}>{ct('cancel')}</Button>
        <Button variant="primary" loading={busy} onClick={() => { void submit(); }}>{ct('submit')}</Button>
      </div>
    </CpFrame>
  );
}

export default function JoinRosterPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  const enId = injected?.route?.enId ?? routed.params?.enId ?? '';
  if (injected) return <JoinView env={injected} cid={cid} enId={enId} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <JoinView env={{ actor, repo, actions: liveCpActions, clubKeys: loadClubMemberKeys, entryUnits: liveEntryUnits, clubJersey: loadClubJersey }} cid={cid} enId={enId} />}
    </LiveBoundary>
  );
}
