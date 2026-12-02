// 教練管理自己報的隊（俱樂部小組，顧問 §3.1199 新卡）。前端判斷只能比後端嚴、不能比後端寬：
// 後端 canManageEntry（FC functions-cp/src/cp/context.ts）＝代表（鏡像 repUids），或「報隊 regRole 是 coach、鏡像 coachUids 有本人、
// entryPrivate.registeredByUid 是本人」。前端另外要求：
// - 總開關 COACH_SUBGROUP_ENTRY_ENABLED 開啟（關閉時一律不是教練管理者，畫面與一般成員相同）；
// - 主站 teams.coachUids 現在也有本人（教練俱樂部清單，文件路徑 id）；
// - 讀得到這隊的 entryPrivate（Rules isCoachRegistrant 也要求鏡像教練），而且 registeredByUid＝本人、regRole＝coach、teamId 相同。
// 代表（repClubs）照代表處理，不走這條。

import { useEffect, useState } from 'preact/hooks';
import type { CpInjectedEnv } from './env';
import type { EntryDoc, EntryPrivateDoc } from './data/types';
import { COACH_SUBGROUP_ENTRY_ENABLED } from './data/entry-units';

export interface CoachManagerInput {
  flag: boolean;
  uid: string | null;
  entry: Pick<EntryDoc, 'id' | 'teamId' | 'regRole'>;
  repClubIds: readonly string[];
  coachClubIds: readonly string[];
  priv: EntryPrivateDoc | null;
}

/** 這一隊我是不是「以教練身分報的、而且現在還能管」的人（純函式）。 */
export function isCoachManager(input: CoachManagerInput): boolean {
  const { flag, uid, entry, priv } = input;
  if (!flag || !uid) return false;
  if (input.repClubIds.includes(entry.teamId)) return false;
  if (entry.regRole !== 'coach') return false;
  if (!input.coachClubIds.includes(entry.teamId)) return false;
  if (!priv || priv.id !== entry.id || priv.teamId !== entry.teamId) return false;
  return priv.registeredByUid === uid && priv.regRole === 'coach';
}

export interface CoachManagerState {
  /** 還在讀（教練俱樂部清單、entryPrivate）。讀完前不出管理按鈕。 */
  pending: boolean;
  mine: boolean;
  /** mine 時才有：聯絡資料。 */
  priv: EntryPrivateDoc | null;
}

const NONE: CoachManagerState = { pending: false, mine: false, priv: null };

/**
 * 名單頁、代填頁、登錄頁共用。不符合前提（旗標關、沒登入、是代表、不是教練報的隊、沒注入讀取）時不發任何讀取。
 * 讀取：教練俱樂部清單（登入期間快取）＋單筆 entryPrivate get（1 讀）。
 */
export function useCoachManager(env: CpInjectedEnv, cid: string, entry: Pick<EntryDoc, 'id' | 'teamId' | 'regRole'> | undefined): CoachManagerState {
  const uid = env.actor.uid ?? '';
  const isRep = !!entry && env.actor.repClubs.some((club) => club.id === entry.teamId);
  const units = env.entryUnits;
  const getPriv = env.repo.getEntryPrivate?.bind(env.repo);
  const eligible = COACH_SUBGROUP_ENTRY_ENABLED && !!uid && !!entry && !isRep && entry.regRole === 'coach' && !!units && !!getPriv;
  const key = eligible && entry ? `${cid}\0${entry.id}\0${uid}` : '';
  const [state, setState] = useState<{ key: string; value: CoachManagerState } | null>(null);

  useEffect(() => {
    if (!key || !entry || !units || !getPriv) return undefined;
    let alive = true;
    void Promise.all([units.coachClubs(uid), getPriv(cid, entry.id)]).then(
      ([clubs, priv]) => {
        if (!alive) return;
        const mine = isCoachManager({
          flag: COACH_SUBGROUP_ENTRY_ENABLED,
          uid,
          entry,
          repClubIds: env.actor.repClubs.map((club) => club.id),
          coachClubIds: clubs.map((club) => club.id),
          priv,
        });
        setState({ key, value: { pending: false, mine, priv: mine ? priv : null } });
      },
      () => {
        if (alive) setState({ key, value: NONE });
      },
    );
    return () => { alive = false; };
    // key 已含 cid、enId、uid；其餘相依跟著 key 變
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return NONE;
  if (state?.key !== key) return { pending: true, mine: false, priv: null };
  return state.value;
}

/** 詳情頁「我的報隊」裡教練報的那幾隊：私密文件是本人以 coach 報的，公開報隊也是 coach 報的才留（純函式）。 */
export function pickCoachEntries(privs: readonly EntryPrivateDoc[], rows: readonly EntryDoc[], uid: string): EntryDoc[] {
  const mine = new Set(privs.filter((p) => p.registeredByUid === uid && p.regRole === 'coach').map((p) => p.id));
  return rows.filter((row) => mine.has(row.id) && row.regRole === 'coach');
}
