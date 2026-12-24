// 觀眾直播彈窗（延後載入）：上面播放、下面選片；分享與檢舉在同一個彈窗裡換內容。
// 打開時讀一次公開清單（登入者另讀自己的歸屬）；之後的分享、移除用回應更新畫面，不重讀。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { openExternal } from '@/core/open-external';
import { isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { BusySpinner } from '@/ui/BusySpinner';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Modal } from '@/ui/Modal';
import { RadioGroup } from '@/ui/RadioGroup';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import { addFanHidden, fanHiddenId, fanInWindow, readFanHidden, type FanItem } from '../data/fan-live';
import type { ReportReason } from '../data/types';
import { formatTaipeiShort } from '../format';
import type { CompetitionsT } from '../i18n';
import { dangerConfirm } from '../ui/danger-confirm';
import { errorOf, reasonText } from '../ui/feedback';
import type { FanContext, FanRequest } from './LiveLinks';
import { LIVE_URL_MAX, parseHighlightUrl, platformOf } from './platforms';
import { Cover, Player } from './VideoDialog';
import './live-link.css';

const REASONS: ReadonlyArray<readonly [ReportReason, string]> = [
  ['inappropriate', 'reportInappropriate'],
  ['privacy', 'reportPrivacy'],
  ['impersonation', 'reportImpersonation'],
  ['fake', 'reportFake'],
  ['other', 'reportOther'],
];

/** 後端錯誤 → 畫面文字。時段帶起訖時間；偶發的內部錯誤落到通用「請稍後再試」。 */
export function fanErrorText(ct: CompetitionsT, err: unknown): string {
  const { reason, params } = errorOf(err);
  if (reason === 'LIVE_LINK_NOT_ALLOWED') return ct('hlBad');
  if (reason === 'MATCH_STATE') return ct('fanCancelled');
  if (reason === 'MAIN_DB_UNAVAILABLE') return ct('fanMainDown');
  if (reason === 'FAN_LIVE_BLOCKED' && params.scope === 'competition') return ct('fanBlockedAll');
  const shown = { ...params };
  for (const key of ['from', 'to']) {
    const at = shown[key];
    if (typeof at === 'number') shown[key] = formatTaipeiShort(at);
  }
  return reasonText(ct, reason, shown);
}

type Screen = { kind: 'list' } | { kind: 'share' } | { kind: 'report'; item: FanItem };

export function FanDialog({ ct, context, request, onCount, onClose }: {
  ct: CompetitionsT;
  context: FanContext;
  request: FanRequest;
  onCount?: (mtId: string, count: number) => void;
  onClose: () => void;
}): JSX.Element {
  const { ports, uid } = context;
  const { cid, mtId } = request;
  const [items, setItems] = useState<FanItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mine, setMine] = useState<string | null>(null);
  const [moderator, setModerator] = useState(false);
  const [hidden, setHidden] = useState<string[]>(readFanHidden);
  const [selected, setSelected] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  const [removing, setRemoving] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [signing, setSigning] = useState(false);
  const [url, setUrl] = useState('');
  const [myName, setMyName] = useState<string | null>(null);
  const [reason, setReason] = useState<ReportReason>('inappropriate');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ring = useActionRingControl();

  useEffect(() => {
    let alive = true;
    Promise.all([
      ports.readList(cid, mtId),
      uid ? ports.readMine(cid, mtId, uid).catch(() => null) : null,
      uid ? context.moderator().catch(() => false) : false,
    ]).then(
      ([rows, f, can]) => {
        if (!alive) return;
        setItems(rows);
        setMine(f);
        setModerator(can);
        onCount?.(mtId, rows.length);
      },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [attempt, uid]);

  const visible = (items ?? []).filter((x) => x.f === mine || !hidden.includes(fanHiddenId(cid, mtId, x)));
  const current = visible.find((x) => x.f === selected) ?? visible[0];
  const own = !!mine && !!items?.some((x) => x.f === mine);
  const canShare = fanInWindow(request.kickoffAt, context.now ?? Date.now());
  const link = parseHighlightUrl(url);
  const youtube = platformOf('youtube')!;

  function back(): void {
    if (sending) return;
    setError(null);
    setScreen({ kind: 'list' });
  }

  async function openShare(): Promise<void> {
    if (!uid) {
      // 只走登入；回來後由本人再按一次，不自動送出。
      if (signing) return;
      setSigning(true);
      try {
        await context.signIn();
      } catch {
        toast.show({ message: ct('reason.UNKNOWN'), tone: 'error' });
      } finally {
        setSigning(false);
      }
      return;
    }
    setUrl('');
    setError(null);
    setScreen({ kind: 'share' });
    if (!myName) void ports.myName(uid).then(setMyName, () => {});
  }

  async function share(): Promise<void> {
    if (sending || !link) return;
    setSending(true);
    setError(null);
    ring.start();
    try {
      const done = await ports.share({ cid, mtId, url: url.trim() });
      if (!(await ring.succeed())) return;
      const rows = items ?? [];
      const item: FanItem = { f: done.f, id: done.id, n: done.n, at: context.now ?? Date.now() };
      setItems(rows.some((x) => x.f === done.f) ? rows.map((x) => (x.f === done.f ? item : x)) : [...rows, item]);
      setMine(done.f);
      setSelected(done.f);
      setScreen({ kind: 'list' });
      onCount?.(mtId, done.count);
      toast.show({ message: ct('fanShared'), tone: 'success' });
    } catch (err) {
      setError(fanErrorText(ct, err));
    } finally {
      ring.fail();
      setSending(false);
    }
  }

  async function remove(item: FanItem): Promise<void> {
    if (removing) return;
    const isMine = item.f === mine;
    const ok = await dangerConfirm(
      isMine ? ct('fanRemoveMine') : ct('fanRemoveOther', { name: item.n }),
      { okText: ct('fanRemove'), danger: true },
    );
    if (!ok) return;
    setRemoving(item.f);
    try {
      // 本人一律走撤回（不會被記成「不能再分享」）。
      const done = isMine ? await ports.withdraw({ cid, mtId }) : await ports.remove({ cid, mtId, f: item.f });
      setItems((rows) => rows?.filter((x) => x.f !== item.f) ?? rows);
      if (isMine) setMine(null);
      onCount?.(mtId, done.count);
      toast.show({ message: ct('fanRemoved'), tone: 'success' });
    } catch (err) {
      toast.show({ message: fanErrorText(ct, err), tone: 'error' });
    } finally {
      setRemoving(null);
    }
  }

  async function report(item: FanItem): Promise<void> {
    if (sending) return;
    const note = detail.trim();
    if (reason === 'other' && !note) {
      setError(ct('reason.FIELD_REQUIRED'));
      return;
    }
    // 審查帳號：檢舉不送出，只跳示範回應。
    if (isReviewerMode()) {
      back();
      showReviewerDemo('report').catch(() => undefined);
      return;
    }
    setSending(true);
    setError(null);
    ring.start();
    try {
      await ports.report({ cid, mtId, f: item.f, reason, ...(note ? { detail: note } : {}) });
      if (!(await ring.succeed())) return;
      setHidden(addFanHidden(fanHiddenId(cid, mtId, item)));
      setScreen({ kind: 'list' });
      toast.show({ message: ct('reportDone'), tone: 'success' });
    } catch (err) {
      setError(fanErrorText(ct, err));
    } finally {
      ring.fail();
      setSending(false);
    }
  }

  function row(item: FanItem): JSX.Element {
    const on = item.f === current?.f;
    const canRemove = item.f === mine || moderator;
    return (
      <li class="lvl-fan" key={item.f}>
        <button type="button" class="lvl-it" aria-current={on ? 'true' : undefined} onClick={() => setSelected(item.f)}>
          <span class="lvl-th">
            <Cover key={item.id} item={{ p: 'youtube', id: item.id }} size={24} />
            {on ? <em>{ct('linkPlaying')}</em> : null}
          </span>
          <span class="lvl-name">
            {item.n}
            {item.at != null ? <span class="lvl-ed__u">{ct('fanAt', { time: formatTaipeiShort(item.at).slice(-5) })}</span> : null}
          </span>
        </button>
        {canRemove ? (
          <button type="button" class="lvl-x" disabled={removing != null} aria-busy={removing === item.f || undefined} aria-label={ct('fanRemoveName', { name: item.n })} onClick={() => { void remove(item); }}>
            {removing === item.f ? <BusySpinner tone="current" /> : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            )}
          </button>
        ) : uid ? (
          <button type="button" class="lvl-x" aria-label={ct('fanReportName', { name: item.n })} onClick={() => { setReason('inappropriate'); setDetail(''); setError(null); setScreen({ kind: 'report', item }); }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 21V4h13l-2.5 4.5L18 13H5" />
            </svg>
          </button>
        ) : null}
      </li>
    );
  }

  function list(): JSX.Element | null {
    if (failed) {
      return (
        <div class="lvl-state" role="alert">
          <p>{ct('loadFailed')}</p>
          <Button variant="secondary" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>{ct('retry')}</Button>
        </div>
      );
    }
    if (!items) return null;
    return (
      <>
        <p class="lvl-vs">{request.vs}</p>
        {current ? (
          <>
            <Player key={`${current.f}:${current.id}`} src={youtube.embedUrl!(current.id)} title={current.n} />
            <div class="lvl-now">
              <strong class="lvl-name">{current.n}</strong>
              <Button variant="secondary" size="sm" onClick={() => { openExternal(youtube.openUrl(current.id)); }}>{ct('liveOpenIn', { name: youtube.label })}</Button>
            </div>
            <ul class="lvl-list lvl-list--scroll">{visible.map(row)}</ul>
          </>
        ) : <p class="lvl-state">{ct('fanEmpty')}</p>}
      </>
    );
  }

  const title = screen.kind === 'share' ? ct('fanShare') : screen.kind === 'report' ? ct('fanReport') : ct('fanTitle');
  const submit = (label: string, run: () => void, disabled: boolean): JSX.Element => (
    <div class="cps-footer">
      <Button variant="secondary" disabled={sending} onClick={back}>{ct('cancel')}</Button>
      <ActionRingButton type="button" class="ui-button ui-button--primary ui-button--md" control={ring} busyLabel={ct('fanSending')} disabled={disabled || sending} onClick={run}>
        {label}
      </ActionRingButton>
    </div>
  );
  const footer = screen.kind === 'share'
    ? submit(ct(own ? 'fanChangeBtn' : 'fanShareBtn'), () => { void share(); }, !link)
    : screen.kind === 'report'
      ? submit(ct('reportSubmit'), () => { void report(screen.item); }, false)
      : items && canShare
        ? (
          <div class="cps-footer">
            <Button variant="primary" loading={signing} onClick={() => { void openShare(); }}>{ct(own ? 'fanChange' : 'fanShare')}</Button>
          </div>
        )
        : undefined;

  return (
    <Modal open title={title} size="lg" class="d2-panel lvl-modal" loading={!items && !failed} busy={sending} footer={footer} onClose={onClose}>
      {screen.kind === 'share' ? (
        <div class="cps-sheet-body">
          <p class="lvl-vs">{request.vs}</p>
          <div>
            <Input label={ct('fanUrl')} value={url} placeholder={ct('hlPh')} disabled={sending} maxLength={LIVE_URL_MAX} onValueChange={(value) => { setUrl(value); setError(null); }} />
            {url.trim() && !link ? <p class="lvl-err" role="alert">{ct('hlBad')}</p> : null}
          </div>
          <p class="cps-note">{myName ? ct('fanPublicNamed', { name: myName }) : ct('fanPublic')}</p>
          <p class="cps-note">{ct('fanNotice')}</p>
          {error ? <p class="cpm-warn" role="alert">{error}</p> : null}
        </div>
      ) : screen.kind === 'report' ? (
        <div class="cps-sheet-body">
          <p class="lvl-vs">{screen.item.n}</p>
          <RadioGroup
            label={ct('reportReason')}
            value={reason}
            onValueChange={(value) => { setReason(value as ReportReason); setError(null); }}
            options={REASONS.map(([value, key]) => ({ value, label: ct(key) }))}
          />
          <Textarea label={ct('reportDetail')} required={reason === 'other'} value={detail} maxLength={300} placeholder={ct('reportDetailPlaceholder')} onValueChange={setDetail} />
          {error ? <p class="cpm-warn" role="alert">{error}</p> : null}
        </div>
      ) : list()}
    </Modal>
  );
}
