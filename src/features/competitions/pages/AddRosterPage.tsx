// 代表代填。生日只用來判斷年齡；組別沒有年齡限制時生日選填，沒填當成年人、照填的名字公開（不遮字）。
// 未成年公開名遮字、不收暱稱。成年暱稱選填；沒填就顯示遮字結果。都不送 publicName。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { PageSpinner } from '@/ui/PageSpinner';
import { rosterFormBlock } from '../access';
import { liveCpActions } from '../actions';
import { maskedPublicName } from '../data/names';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { isMinorAt } from '../format';
import { LiveBoundary } from '../live';
import { buildAddInput, type PositionChoice } from '../payload';
import { CpError, CpLoadFailed, errorOf, loadFailOf, reasonText, RosterBlocked } from '../ui/feedback';
import { DateField, POSITION_TEXT_MAX, PositionField } from '../ui/fields';
import { CpCard, CpFrame, CpI18nPending } from '../ui/shell';
import { StatusTag } from '../ui/status-tag';
import { useCoachManager } from '../coach-manage';
import { liveEntryUnits } from '../data/entry-units';
import { jerseyInputOf } from '../data/jersey';

async function loadHead(env: CpInjectedEnv, cid: string): Promise<CpBundle> {
  const [competition, divisions, entries] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    env.repo.listEntries(cid),
  ]);
  return { competition, divisions, entries, roster: [], privates: [], staff: null };
}

function codePoints(value: string): number {
  return [...value].length;
}

function AddView({ env, cid, enId }: { env: CpInjectedEnv; cid: string; enId: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  // 三個出口（成功、返回、取消）都回上一頁；直開網址時才導到名單頁。原本 route() 再推一筆名單頁，
  // 名單頁的「<」（history.back）又回到這裡，形成循環（11-20 模擬器預演；取代 route(名單頁)）。
  const backToRoster = useGoBack(`/competitions/${cid}/entries/${enId}`);
  const prefill = env.preview?.prefillForm === true;
  const adultSeed = env.preview?.repAdult === true || env.preview?.repNick === true;
  const nickSeed = env.preview?.repNick === true;
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  const [realName, setRealName] = useState(prefill ? (adultSeed ? '王小範' : '歐陽小明') : '');
  const [birthday, setBirthday] = useState(prefill ? (adultSeed ? '1990-05-20' : '2016-05-20') : '');
  const [number, setNumber] = useState(prefill ? (adultSeed ? '10' : '14') : '');
  const [position, setPosition] = useState<PositionChoice>(prefill ? (adultSeed ? 'MF' : 'FW') : 'none');
  const [positionText, setPositionText] = useState('');
  const [nickname, setNickname] = useState(nickSeed ? '阿範' : '');
  const [guardian, setGuardian] = useState(prefill && !adultSeed);
  const [privacy, setPrivacy] = useState(prefill && !adultSeed);
  // field：前端檢查擋下時是哪一欄（文案盤點 B14），錯誤畫在那一欄；伺服器錯誤沒有 field，畫在底下。
  const [error, setError] = useState<{ reason: string; params?: Record<string, unknown>; field?: 'number' | 'realName' } | null>(null);
  const [busy, setBusy] = useState(false);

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

  // 教練代填自己報的隊（後端 addRosterByRep 的 canManageEntry）；hook 在提早 return 之前叫。
  const coach = useCoachManager(env, cid, bundle?.entries.find((row) => row.id === enId));
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;

  const entry = bundle?.entries.find((row) => row.id === enId) ?? null;
  const division = bundle?.divisions.find((row) => row.dvId === entry?.dvId);
  const competition = bundle?.competition ?? null;
  const now = env.now ?? Date.now();
  const basis = competition?.ageBasisAt ?? competition?.firstMatchAt ?? now;
  // 讀不到組別時當成有年齡限制（生日必填），與後端一致（Opus 審 P2）
  const ageLimited = !division || division.minAge != null || division.maxAge != null;
  // 沒有年齡限制的組別：一律當成沒生日（不顯示生日欄、不做生日檢查、送出不含生日）
  const noBirthday = !ageLimited || birthday.trim() === '';
  const ageFlag = noBirthday ? null : isMinorAt(birthday, basis);
  const minor = ageFlag === true;
  const adult = ageFlag === false;
  const noAgeBirthday = !ageLimited;
  // 組別載入後變成無年齡限制時，把可能的前置生日清掉，避免送出時還原舊值
  useEffect(() => {
    if (!ageLimited && birthday !== '') setBirthday('');
  }, [ageLimited, birthday]);
  const shown = noAgeBirthday
    ? realName.trim()
    : (adult && nickname.trim() ? nickname.trim() : maskedPublicName(realName));
  const ackKey = noAgeBirthday ? 'ackPublicName' : (adult && nickname.trim() ? 'ackNickname' : 'ackMasked');

  const fieldError = (field: 'number' | 'realName'): string | undefined => {
    if (error?.field !== field) return undefined;
    return field === 'number' && error.reason === 'FIELD_RANGE' ? ct('jerseyRange') : reasonText(ct, error.reason, error.params);
  };

  async function submit(): Promise<void> {
    if (!realName.trim()) {
      setError({ reason: 'REAL_NAME_REQUIRED', field: 'realName' });
      return;
    }
    if (ageLimited && noBirthday) {
      setError({ reason: 'FIELD_REQUIRED' });
      return;
    }
    if (!noBirthday && isMinorAt(birthday, basis) == null) {
      setError({ reason: 'BIRTHDAY_INVALID' });
      return;
    }
    // 背號選填（設計書 6.3）：空白＝null（不要背號），0～999 才送。
    const parsed = jerseyInputOf(number);
    if (parsed === 'bad') {
      setError({ reason: 'FIELD_RANGE', field: 'number' });
      return;
    }
    const customLen = codePoints(positionText.trim());
    if (position === 'custom' && (customLen < 1 || customLen > POSITION_TEXT_MAX)) {
      setError({ reason: 'FIELD_LENGTH', params: { min: 1, max: POSITION_TEXT_MAX } });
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
      await env.actions.addRosterByRep(buildAddInput({
        cid,
        enId,
        number: parsed,
        position,
        positionText,
        minor,
        nickname: adult ? nickname : '',
        realName,
        guardianConsent: guardian,
        birthday,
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
    return <CpLoadFailed title={ct('addTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }

  // 代表清單還沒回來時，空陣列不代表「不是代表」（一致性盤點 #21，與登錄頁同一條）。
  if (env.actor.repClubsPending === true || coach.pending) return <div class="cps-root"><PageSpinner /></div>;
  const block = rosterFormBlock({
    kind: 'rep',
    isMember: env.actor.memberClubIds.includes(entry?.teamId ?? ''),
    isRep: env.actor.repClubs.some((club) => club.id === entry?.teamId) || coach.mine,
    status: entry?.status ?? null,
    locked: competition.rostersLockedAt != null,
    started: now >= competition.firstMatchAt,
  });
  if (block) return <RosterBlocked reason={block} cid={cid} enId={enId} />;

  return (
    <CpFrame title={ct('addTitle')} context={competition.name} onBack={backToRoster}>
      {/* 新外觀卡 3-2：隊伍卡縮成一列（隊名可縮並省略、組別賽制不換行） */}
      <CpCard class="cp3-jteam">
        <h2 class="cps-title">{entry?.name ?? ''}</h2>
        {division ? <p class="cps-sub">{division.name}　{ct('formatN', { n: division.playersOnField })}</p> : null}
      </CpCard>
      <CpCard>
        <div class="cps-fields cp3-jform">
          <Input label={division?.requireRealName ? ct('realName') : ct('realNameNick')} required value={realName} maxLength={40} error={fieldError('realName')} onValueChange={setRealName} />
          {ageLimited ? (
            <div>
              <DateField id="cp-birthday" label={ct('birthday')} required value={birthday} onValueChange={setBirthday} />
              <p class="cps-cap cp3-cap">{ct('birthdayHint')}</p>
            </div>
          ) : null}
          {minor ? (
            <div class="cps-hint-line"><StatusTag kind="neutral" label={ct('minor')} /></div>
          ) : null}
          <div class="cps-grid2">
            <Input label={ct('number')} type="number" value={number} min={0} max={999} error={fieldError('number')} onValueChange={setNumber} />
            <div />
          </div>
          <PositionField value={position} text={positionText} onChange={(next, text) => { setPosition(next); setPositionText(text); }} />
          {shown ? <p class="cps-sub cp3-pubname" data-public-name>{ct('maskedPreview', { name: shown })}</p> : null}
          {!ageLimited ? <p class="cps-cap cp3-cap">{ct('proxyNameHint')}</p> : null}
          {adult ? (
            <Input label={ct('nickname')} value={nickname} maxLength={20} onValueChange={setNickname} />
          ) : null}
          {minor ? <p class="cps-privacy cps-pre">{ct('minorPublic')}{'\n'}{ct('minorRealName')}</p> : null}
          {minor ? <Checkbox label={ct('guardianConsent')} checked={guardian} onCheckedChange={setGuardian} /> : null}
          <Checkbox label={ct(ackKey)} checked={privacy} onCheckedChange={setPrivacy} />
          {error && !error.field ? <CpError reason={error.reason} params={error.params} /> : null}
        </div>
      </CpCard>
      <div class="cps-actions cp3-jact">
        <Button variant="secondary" onClick={backToRoster}>{ct('cancel')}</Button>
        <Button variant="primary" loading={busy} onClick={() => { void submit(); }}>{ct('addSubmit')}</Button>
      </div>
    </CpFrame>
  );
}

export default function AddRosterPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  const enId = injected?.route?.enId ?? routed.params?.enId ?? '';
  if (injected) return <AddView env={injected} cid={cid} enId={enId} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <AddView env={{ actor, repo, actions: liveCpActions, entryUnits: liveEntryUnits }} cid={cid} enId={enId} />}
    </LiveBoundary>
  );
}
