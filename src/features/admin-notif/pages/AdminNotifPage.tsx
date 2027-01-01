import './admin-notif.css';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { useGoBack } from '@/core/back-guard';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { useT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';

import {
  canEnterNotifSettings,
  canToggleNotifSettings,
  loadNotifToggles,
  loadPushStatus,
  resolveNotifSwitches,
  saveNotifToggles,
  type NotifSnapshot,
  type NotifSwitchKey,
  type NotifSwitches,
  type PushStatus,
} from '../data/notif-toggles';

type AppRoute = 'direct' | 'inbox' | 'pm';
type LineRoute = 'fixed' | 'none' | NotifSwitchKey;

interface NotifRow {
  key: string;
  app: AppRoute;
  line: LineRoute;
}

interface NotifGroup {
  key: string;
  rows: readonly NotifRow[];
}

const GROUPS = [
  {
    key: 'activity',
    rows: [
      { key: 'signup', app: 'direct', line: 'none' },
      { key: 'waitlist', app: 'direct', line: 'none' },
      { key: 'cancelled', app: 'inbox', line: 'fixed' },
      { key: 'changed', app: 'inbox', line: 'fixed' },
      {
        key: 'relisted',
        app: 'inbox',
        line: 'type_event_relisted',
      },
      { key: 'comment', app: 'inbox', line: 'fixed' },
      { key: 'digest', app: 'direct', line: 'none' },
    ],
  },
  {
    key: 'social',
    rows: [
      { key: 'private', app: 'pm', line: 'none' },
      { key: 'friend', app: 'inbox', line: 'none' },
      { key: 'club', app: 'inbox', line: 'category_system' },
      { key: 'tournament', app: 'inbox', line: 'none' },
    ],
  },
  {
    key: 'admin',
    rows: [
      { key: 'targeted', app: 'inbox', line: 'fixed' },
      { key: 'everyone', app: 'inbox', line: 'none' },
    ],
  },
] as const satisfies readonly NotifGroup[];

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      baseline: NotifSnapshot;
      values: NotifSwitches;
    };

type PushState = PushStatus | null | undefined;

function BellIcon(): JSX.Element {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </svg>
  );
}

function LineIcon(): JSX.Element {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 2C6.48 2 2 5.83 2 10.5c0 4.18 3.66 7.68 8.58 8.38.33.07.78.22.9.5.1.26.07.66.03.92l-.15.86c-.04.26-.2 1.01.88.55s5.88-3.47 8.03-5.93C22.08 13.79 22 12.18 22 10.5 22 5.83 17.52 2 12 2z" />
    </svg>
  );
}

function isAppPaused(
  status: PushState,
  route: AppRoute,
): boolean {
  if (status == null) return false;
  if (!status.app) return true;
  if (route === 'pm') return !status.pm;
  return !status.inbox && route === 'inbox';
}

function PushStatusCard({
  status,
}: {
  status: PushState;
}): JSX.Element {
  const t = useT();

  let appText = '…';
  let iosText = '…';
  let appTone = 'pending';
  let iosTone = 'pending';

  if (status === null) {
    appText = t('admin-notif.status.unavailable');
    iosText = t('admin-notif.status.unavailable');
    appTone = 'unknown';
    iosTone = 'unknown';
  } else if (status !== undefined) {
    appText = !status.app
      ? t('admin-notif.status.off')
      : status.inbox
        ? t('admin-notif.status.on')
        : t('admin-notif.status.limited');

    appTone = !status.app
      ? 'off'
      : status.inbox
        ? 'on'
        : 'limited';

    iosText = status.ios === 'on'
      ? t('admin-notif.status.on')
      : status.ios === 'test'
        ? t('admin-notif.status.test')
        : t('admin-notif.status.off');

    iosTone = status.ios;
  }

  return (
    <div class="notif-card notif-status-card" aria-live="polite">
      <div class="notif-status-row" data-notif-status="app">
        <span>{t('admin-notif.appPush')}</span>
        <strong class={`notif-status-value is-${appTone}`}>
          {appText}
        </strong>
      </div>
      <div class="notif-status-row" data-notif-status="ios">
        <span>iPhone</span>
        <strong class={`notif-status-value is-${iosTone}`}>
          {iosText}
        </strong>
      </div>
    </div>
  );
}

function NotifSettingsPanel({
  viewer,
}: {
  viewer: ViewerView;
}): JSX.Element {
  const t = useT();
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [push, setPush] = useState<PushState>(undefined);
  const [loadSeq, setLoadSeq] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const ring = useActionRingControl();
  const canToggle = canToggleNotifSettings(viewer);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;

    async function readSettings(): Promise<void> {
      setLoad({ status: 'loading' });

      try {
        const baseline = await loadNotifToggles();

        if (alive) {
          setLoad({
            status: 'ready',
            baseline,
            values: resolveNotifSwitches(baseline),
          });
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[NotifSettings] load failed:', err);

        if (alive) setLoad({ status: 'error' });
      }
    }

    async function readStatus(): Promise<void> {
      setPush(undefined);

      try {
        const result = await loadPushStatus();
        if (alive) setPush(result);
      } catch {
        if (alive) setPush(null);
      }
    }

    void readSettings();
    void readStatus();

    return () => {
      alive = false;
    };
  }, [loadSeq]);

  if (load.status === 'loading') {
    return <PageSpinner />;
  }

  if (load.status === 'error') {
    return (
      <div class="notif-state" role="alert">
        <div>{t('admin-notif.loadError')}</div>
        <button
          type="button"
          class="outline-btn"
          onClick={() => setLoadSeq((n) => n + 1)}
        >
          {t('admin-notif.retry')}
        </button>
      </div>
    );
  }

  const { baseline, values } = load;
  const previous = resolveNotifSwitches(baseline);

  const dirty =
    previous.category_system !== values.category_system
    || previous.type_event_relisted !== values.type_event_relisted;

  function isLocked(key: NotifSwitchKey): boolean {
    return key === 'type_event_relisted'
      && !baseline.canEnableActivity;
  }

  function setValue(key: NotifSwitchKey, checked: boolean): void {
    if (!canToggle || savingRef.current || isLocked(key)) return;

    setLoad((current) => {
      if (current.status !== 'ready') return current;

      return {
        ...current,
        values: {
          ...current.values,
          [key]: checked,
        },
      };
    });
  }

  async function handleSave(): Promise<void> {
    if (savingRef.current || !dirty || !canToggle) return;

    savingRef.current = true;
    setSaving(true);
    ring.start();

    try {
      const saved = await saveNotifToggles(
        baseline,
        values,
        viewer,
      );

      if (mountedRef.current) {
        setLoad({
          status: 'ready',
          baseline: saved,
          values: resolveNotifSwitches(saved),
        });
      }

      const mounted = await ring.succeed();

      if (mounted && mountedRef.current) {
        toast.show({
          message: t('admin-notif.saved'),
          tone: 'success',
        });
      }
    } catch (err) {
      ring.fail();

      // eslint-disable-next-line no-console
      console.error('[NotifSettings] save failed:', err);

      if (mountedRef.current) {
        toast.show({
          message: t('admin-notif.saveFailed'),
          tone: 'error',
        });
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  // 後台不能單獨關的格子：會送，或「—」
  function fixedCell(channel: 'app' | 'line', sends: boolean): JSX.Element {
    if (sends) {
      return <span class="notif-cell notif-fixed" data-channel={channel}>{t('admin-notif.fixed')}</span>;
    }
    return (
      <span class="notif-cell notif-none" data-channel={channel}>
        <span aria-hidden="true">—</span>
        <span class="notif-sr-only">{t('admin-notif.none')}</span>
      </span>
    );
  }

  function lineCell(
    route: LineRoute,
    label: string,
  ): JSX.Element {
    if (route === 'fixed' || route === 'none') return fixedCell('line', route === 'fixed');

    const locked = isLocked(route);
    const disabled = !canToggle || saving || locked;

    return (
      <span class="notif-cell" data-channel="line">
        <label class="toggle-switch">
          <input
            type="checkbox"
            data-notif-toggle-key={route}
            aria-label={`${label} LINE`}
            checked={values[route]}
            disabled={disabled}
            onChange={(event) => {
              const input = event.currentTarget;

              if (!canToggle || savingRef.current || locked) {
                input.checked = values[route];
                return;
              }

              setValue(route, input.checked);
            }}
          />
          <span class="toggle-slider"></span>
        </label>
      </span>
    );
  }

  function renderRow(row: NotifRow): JSX.Element {
    const label = t(`admin-notif.row.${row.key}`);
    const paused = isAppPaused(push, row.app);

    return (
      <div
        class="notif-grid notif-row"
        key={row.key}
        data-notif-row={row.key}
      >
        <span class="notif-label">{label}</span>

        {fixedCell('app', !paused)}

        {lineCell(row.line, label)}
      </div>
    );
  }

  return (
    <div class="notif-panel">
      <PushStatusCard status={push} />

      <div class="notif-grid notif-columns">
        <span aria-hidden="true"></span>
        <span class="notif-column notif-column-app">
          <BellIcon />
          App
        </span>
        <span class="notif-column notif-column-line">
          <LineIcon />
          LINE
        </span>
      </div>

      {GROUPS.map((group) => (
        <section
          class="notif-group"
          key={group.key}
          data-notif-group={group.key}
        >
          <h3 class="notif-sec">
            {t(`admin-notif.group.${group.key}`)}
          </h3>

          <div class="notif-card">
            {group.rows.map(renderRow)}
          </div>
        </section>
      ))}

      {canToggle ? (
        <ActionRingButton
          type="button"
          class="primary-btn full-width notif-save"
          id="notif-settings-save-btn"
          control={ring}
          busyLabel={t('admin-notif.saving')}
          disabled={saving || !dirty}
          onClick={() => {
            void handleSave();
          }}
        >
          {saving
            ? t('admin-notif.saving')
            : t('admin-notif.save')}
        </ActionRingButton>
      ) : null}
    </div>
  );
}

export default function AdminNotifPage(): JSX.Element {
  const t = useT();
  const viewer = useViewer();
  const goBack = useGoBack('/');

  const waiting = !viewer.uid
    ? getLastKnownAuthUid() !== null
    : !isViewerPermissionsLoaded(viewer);

  const canEnter = !waiting && canEnterNotifSettings(viewer);

  let body: JSX.Element;

  if (waiting) {
    body = <PageSpinner />;
  } else if (!canEnter) {
    body = <EmptyState title={t('admin-notif.noPermission')} />;
  } else {
    body = (
      <NotifSettingsPanel
        key={viewer.uid ?? ''}
        viewer={viewer}
      />
    );
  }

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-admin-notif">
        <div class="page-header">
          <button
            type="button"
            class="back-btn"
            aria-label={t('admin-notif.back')}
            onClick={goBack}
          >
            <svg
              class="back-btn-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>

          <h2>{t('admin-notif.title')}</h2>
        </div>

        {body}
      </section>
    </div>
  );
}
