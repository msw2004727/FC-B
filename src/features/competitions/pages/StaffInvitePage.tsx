// 邀請記分員（K11）。主辦或共同主辦選角色與場次 → createInvite → 顯示連結（只顯示這一次）。
// 連結格式見 data/invite-link.ts（代碼放 # 之後，不放查詢字串）。代碼不寫進 log 或 toast。
// 站長 12-08：代碼另記在這支裝置（data/invite-code-store.ts），人員頁「尚未使用的邀請」可再複製；取代原「只留在這一頁的記憶體」。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { EXTERNAL_WINDOW_NAME, isDesktopBrowser, lineShareUrl, openExternal, openWindow } from '@/core/open-external';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';
import { isCpAdmin } from '../access';
import { liveCpActions } from '../actions';
import { buildInviteUrl } from '../data/invite-link';
import { rememberInviteCode } from '../data/invite-code-store';
import type { ScoreRole } from '../data/staff-assign';
import { resolveHostAccess } from '../data/host-access';
import { recallCompName, rememberCompName } from '../data/comp-name-hint';
import type { CompetitionDoc, MatchDoc } from '../data/types';
import type { CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { formatTaipeiShort } from '../format';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { InviteLinkCard, StaffAssignScreen, StaffDeniedScreen } from '../step4b/staff';
import { S4bFrame } from '../step4b/ui';
import { errorOf, reasonText } from '../ui/feedback';
import { CpI18nPending, useGoCpHome } from '../ui/shell';
import { assignDays } from './StaffAssignPage';

/** 剪貼簿 API 不能用時退回 textarea。 */
export async function copyInviteText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下面
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    try {
      ta.select();
      return Boolean(document.execCommand?.('copy'));
    } finally {
      ta.remove();
    }
  } catch {
    return false;
  }
}

export function inviteRoleText(ct: CompetitionsT, roles: readonly string[]): string {
  const scorer = roles.includes('scorer');
  const referee = roles.includes('referee');
  if (scorer && referee) return ct('inviteRoleBoth');
  return referee ? ct('roleReferee') : ct('roleScorer');
}

interface Created {
  url: string;
  role: ScoreRole;
  expiresAt: number;
}

function StaffInviteView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  // 返回退回人員頁（直開才取代成人員頁）；權限不足畫面回賽事首頁。都不再 route() 多推一筆。
  const back = useGoBack(`/competitions/${cid}/staff`);
  const goHome = useGoCpHome(cid);
  const [phase, setPhase] = useState<'loading' | 'denied' | 'ready' | 'error'>('loading');
  const [matches, setMatches] = useState<MatchDoc[]>([]);
  const [venues, setVenues] = useState<CompetitionDoc['venues']>([]);
  // 頁首賽事名小字：這頁讀到賽事文件（代表那條路、或需要場地名）就用它，否則用報隊管理、排賽程記下的名稱（不為名稱多讀）。
  const [compName, setCompName] = useState<string | undefined>(() => recallCompName(cid));
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [role, setRole] = useState<ScoreRole>('scorer');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Created | null>(null);

  const repKey = env.actor.repClubs.map((club) => club.id).join('\n');
  const repPending = env.actor.repClubsPending === true;

  useEffect(() => {
    // 代表清單還在讀：空清單不代表不是代表，先等（不發讀取）。
    if (env.actor.authPending || repPending) return undefined;
    let alive = true;
    setPhase('loading');
    void (async () => {
      const uid = env.actor.uid;
      if (!uid) {
        if (alive) setPhase('denied');
        return;
      }
      const staff = await env.repo.getStaff(cid, uid);
      if (!alive) return;
      const access = await resolveHostAccess({
        repo: env.repo,
        cid,
        staffRoles: staff?.roles ?? [],
        repClubIds: env.actor.repClubs.map((club) => club.id),
        isAdmin: isCpAdmin(env.actor.role),
      });
      if (!alive) return;
      if (!access.allowed) {
        setPhase('denied');
        return;
      }
      const matchList = await env.repo.listMatches(cid);
      if (!alive) return;
      const needVenue = matchList.some((match) => !match.venueName && match.venueIdx != null);
      // 代表判斷已讀過賽事就沿用，不再讀。
      const competition = needVenue ? (access.competition ?? await env.repo.getCompetition(cid)) : null;
      if (!alive) return;
      setVenues(competition?.venues ?? []);
      const loadedComp = competition ?? access.competition;
      if (loadedComp) rememberCompName(cid, loadedComp.name);
      setCompName(loadedComp?.name ?? recallCompName(cid));
      setMatches(matchList);
      setPhase('ready');
    })().catch(() => {
      if (alive) setPhase('error');
    });
    return () => {
      alive = false;
    };
    // repKey 代表 env.actor.repClubs 的內容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.authPending, env.actor.role, env.actor.uid, env.repo, repKey, repPending]);

  async function submit(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError('');
    const order = assignDays(ct, matches, venues).flatMap((group) => group.matches.map((match) => match.id));
    const matchIds = order.filter((id) => picked.has(id));
    try {
      const create = env.actions.createInvite;
      const result = await create({ cid, roles: [role], matchIds });
      const origin = typeof window === 'undefined' ? '' : window.location.origin;
      rememberInviteCode(cid, result.ivId, result.code, result.expiresAt);
      setCreated({ url: buildInviteUrl(origin, cid, result.ivId, result.code), role, expiresAt: result.expiresAt });
    } catch (err) {
      const info = errorOf(err);
      setError(reasonText(ct, info.reason, info.params));
    } finally {
      setSaving(false);
    }
  }

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (env.actor.authPending || repPending || phase === 'loading') return <div class="cps-root"><PageSpinner /></div>;
  if (phase === 'denied' || phase === 'error' || !env.actor.uid) {
    return (
      <StaffDeniedScreen
        title={ct('staffInviteTitle')}
        message={phase === 'error' ? ct('loadFailed') : ct('staffNoPermission')}
        failed={phase === 'error'}
        backLabel={ct('backToCompetition')}
        onBack={goHome}
      />
    );
  }
  if (created) {
    const url = created.url;
    const copyLink = (): void => {
      void copyInviteText(url).then((ok) => {
        toast.show({ message: ok ? ct('inviteCopied') : ct('inviteCopyFailed'), tone: ok ? 'success' : 'error' });
      });
    };
    const shareToLine = (): void => {
      const share = lineShareUrl(`${ct('inviteShareText')}\n${url}`, url);
      if (!isDesktopBrowser()) openExternal(share);
      else if (!openWindow(share, EXTERNAL_WINDOW_NAME)) copyLink();
    };
    return (
      <S4bFrame title={ct('staffInviteTitle')} screen="staff-invite-link" context={compName} onBack={back} flat>
        <InviteLinkCard
          title={ct('inviteLinkTitle')}
          url={url}
          once={ct('inviteOnce')}
          roleLine={`${ct('staffRole')}：${inviteRoleText(ct, [created.role])}`}
          expiresLine={ct('inviteExpires', { date: formatTaipeiShort(created.expiresAt) })}
          copyLabel={ct('inviteCopy')}
          shareLabel={ct('inviteShareLine')}
          onCopy={copyLink}
          onShare={shareToLine}
        />
      </S4bFrame>
    );
  }
  return (
    <StaffAssignScreen
      title={ct('staffInviteTitle')}
      screen="staff-invite-form"
      flat
      context={compName}
      showPerson={false}
      days={assignDays(ct, matches, venues)}
      picked={picked}
      onToggle={(id, on) => {
        setPicked((prev) => {
          const next = new Set(prev);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        });
      }}
      role={role}
      onRole={setRole}
      roleLabel={ct('staffRolePickInvite')}
      scorerLabel={ct('roleScorer')}
      refereeLabel={ct('roleReferee')}
      scorerDesc={ct('roleScorerDesc')}
      refereeDesc={ct('roleRefereeDesc')}
      roleNote={ct('roleSameNote')}
      saveLabel={ct('inviteCreate')}
      saving={saving}
      error={error}
      onSave={() => { void submit(); }}
      onBack={back}
    />
  );
}

export default function StaffInvitePage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <StaffInviteView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <StaffInviteView env={{ actor, repo, actions: liveCpActions, route: { cid } }} cid={cid} />}
    </LiveBoundary>
  );
}
