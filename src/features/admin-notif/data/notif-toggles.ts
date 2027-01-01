import type { Firestore } from 'firebase/firestore';

import { tallyWrite } from '@/core/tally';
import { callFn } from '@/data/callables';
import type { GetPushStatusResponse } from '@/data/contract/callables';
import { getFirebase as defaultGetFirebase } from '@/data/firebase';
import { loadFirestoreSdk, type FirestoreSdk } from '@/data/firestore-sdk';
import { assertAllowedFields } from '@/data/write-guard';

export const NOTIF_ENTRY_PERMISSION = 'admin.notif.entry';
export const NOTIF_TOGGLE_PERMISSION = 'admin.notif.toggle';

export const NOTIF_DOC_COLLECTION = 'siteConfig';
export const NOTIF_DOC_ID = 'featureFlags';
export const NOTIF_FIELD = 'notificationToggles';

export const NOTIF_TOGGLE_ALLOWED_KEYS = [
  'category_activity',
  'category_system',
  'type_event_relisted',
] as const;

export const NOTIF_SWITCH_KEYS = [
  'type_event_relisted',
  'category_system',
] as const;

export type NotifToggleKey = (typeof NOTIF_TOGGLE_ALLOWED_KEYS)[number];
export type NotifSwitchKey = (typeof NOTIF_SWITCH_KEYS)[number];

export type NotifToggles = Record<NotifToggleKey, boolean>;
export type NotifSwitches = Record<NotifSwitchKey, boolean>;
export type NotifPatch = Partial<NotifToggles>;

export interface NotifSnapshot {
  toggles: NotifToggles;
  canEnableActivity: boolean;
}

export type PushStatus = GetPushStatusResponse;

export interface NotifActor {
  uid: string | null;
  hasPermission(code: string): boolean;
}

export interface NotifDeps {
  getFirebase?: () => Promise<{ db: Firestore }>;
  loadSdk?: () => Promise<FirestoreSdk>;
}

export function canEnterNotifSettings(
  actor: NotifActor | null | undefined,
): boolean {
  return !!actor
    && typeof actor.uid === 'string'
    && actor.uid.length > 0
    && actor.hasPermission(NOTIF_ENTRY_PERMISSION) === true;
}

export function canToggleNotifSettings(
  actor: NotifActor | null | undefined,
): boolean {
  return !!actor
    && typeof actor.uid === 'string'
    && actor.uid.length > 0
    && actor.hasPermission(NOTIF_TOGGLE_PERMISSION) === true;
}

export class NotifWriteError extends Error {
  readonly code:
    | 'permission-denied'
    | 'invalid-payload'
    | 'activity-not-isolated';

  constructor(code: NotifWriteError['code'], message: string) {
    super(message);
    this.name = 'NotifWriteError';
    this.code = code;
  }
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
}

export function resolveNotifToggles(raw: unknown): NotifSnapshot {
  const source = asRecord(raw);

  const toggles: NotifToggles = {
    category_activity: source.category_activity !== false,
    category_system: source.category_system !== false,
    type_event_relisted: source.type_event_relisted !== false,
  };

  // 活動總開關原本關閉時，避免連帶開啟其他既有活動類型。
  const canEnableActivity = toggles.category_activity || (
    source.type_signup_success === false
    && source.type_cancel_signup === false
    && source.type_waitlist_demoted === false
  );

  return { toggles, canEnableActivity };
}

export function resolveNotifSwitches(
  snapshot: NotifSnapshot,
): NotifSwitches {
  const { toggles } = snapshot;

  return {
    type_event_relisted:
      toggles.category_activity && toggles.type_event_relisted,
    category_system: toggles.category_system,
  };
}

export function validateNotifToggles(
  value: unknown,
): value is NotifPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const allowed = new Set<string>(NOTIF_TOGGLE_ALLOWED_KEYS);

  return Object.entries(value).every(
    ([key, item]) => allowed.has(key) && typeof item === 'boolean',
  );
}

function validateSwitches(value: unknown): value is NotifSwitches {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const source = value as Record<string, unknown>;

  return Object.keys(source).length === NOTIF_SWITCH_KEYS.length
    && NOTIF_SWITCH_KEYS.every(
      (key) => Object.prototype.hasOwnProperty.call(source, key)
        && typeof source[key] === 'boolean',
    );
}

export function buildNotifPatch(
  baseline: NotifSnapshot,
  values: NotifSwitches,
): NotifPatch {
  if (!validateSwitches(values)) {
    throw new NotifWriteError('invalid-payload', 'invalid switches');
  }

  const previous = resolveNotifSwitches(baseline);
  const patch: NotifPatch = {};

  if (values.category_system !== previous.category_system) {
    patch.category_system = values.category_system;
  }

  if (values.type_event_relisted !== previous.type_event_relisted) {
    if (values.type_event_relisted) {
      if (!baseline.toggles.category_activity) {
        if (!baseline.canEnableActivity) {
          throw new NotifWriteError(
            'activity-not-isolated',
            'other activity notifications may be enabled',
          );
        }

        patch.category_activity = true;
      }

      if (!baseline.toggles.type_event_relisted) {
        patch.type_event_relisted = true;
      }
    } else {
      patch.type_event_relisted = false;
    }
  }

  return patch;
}

async function getContext(
  deps: NotifDeps,
): Promise<{ db: Firestore; sdk: FirestoreSdk }> {
  const [{ db }, sdk] = await Promise.all([
    (deps.getFirebase ?? defaultGetFirebase)(),
    (deps.loadSdk ?? loadFirestoreSdk)(),
  ]);

  return { db, sdk };
}

export async function loadNotifToggles(
  deps: NotifDeps = {},
): Promise<NotifSnapshot> {
  const { db, sdk } = await getContext(deps);
  const ref = sdk.doc(db, NOTIF_DOC_COLLECTION, NOTIF_DOC_ID);
  const snap = await sdk.getDoc(ref);
  const data = snap.exists() ? asRecord(snap.data()) : {};

  return resolveNotifToggles(data[NOTIF_FIELD]);
}

export async function loadPushStatus(): Promise<PushStatus> {
  const result: unknown = await callFn('getPushStatus', {});
  const data = asRecord(result);

  if (
    typeof data.app !== 'boolean'
    || typeof data.inbox !== 'boolean'
    || typeof data.pm !== 'boolean'
    || (
      data.ios !== 'on'
      && data.ios !== 'test'
      && data.ios !== 'off'
    )
  ) {
    throw new Error('invalid getPushStatus response');
  }

  return {
    app: data.app,
    inbox: data.inbox,
    pm: data.pm,
    ios: data.ios,
  };
}

export async function saveNotifToggles(
  baseline: NotifSnapshot,
  values: NotifSwitches,
  actor: NotifActor | null | undefined,
  deps: NotifDeps = {},
): Promise<NotifSnapshot> {
  if (!canToggleNotifSettings(actor)) {
    throw new NotifWriteError(
      'permission-denied',
      `${NOTIF_TOGGLE_PERMISSION} required`,
    );
  }

  const patch = buildNotifPatch(baseline, values);

  if (!validateNotifToggles(patch)) {
    throw new NotifWriteError(
      'invalid-payload',
      'invalid notificationToggles',
    );
  }

  if (Object.keys(patch).length === 0) {
    return baseline;
  }

  const payload: Record<string, unknown> = {
    [NOTIF_FIELD]: patch,
  };

  assertAllowedFields('notif.save', payload, [NOTIF_FIELD]);

  const { db, sdk } = await getContext(deps);
  const ref = sdk.doc(db, NOTIF_DOC_COLLECTION, NOTIF_DOC_ID);

  await tallyWrite('admin_notif', () =>
    sdk.setDoc(ref, payload, { merge: true }),
  );

  return {
    toggles: {
      ...baseline.toggles,
      ...patch,
    },
    canEnableActivity:
      baseline.canEnableActivity || patch.category_activity === true,
  };
}
