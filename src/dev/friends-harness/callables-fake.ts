// 截圖台：callFn 換成本機假回應（socialAction 照伺服器規則改 store 的 graph，延遲 700ms 讓「處理中」細線拍得到）。
import { DB, ME, nameOf } from './store';

export * from '../../data/callables';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function graph() {
  return DB[`socialGraph/${ME}`] as {
    entries: Record<string, Record<string, unknown>>;
    pendingOut: Record<string, unknown>;
    pendingIn: Record<string, unknown>;
  };
}

function social(req: { action: string; peerUid: string }) {
  const g = graph();
  const peer = req.peerUid;
  const e = g.entries[peer] ?? { f: false, fr: false, n: nameOf(peer) };
  switch (req.action) {
    case 'follow': e.f = true; break;
    case 'unfollow': e.f = false; break;
    case 'request': e.f = true; g.pendingOut[peer] = { at: Date.now(), exp: Date.now() + 14 * 86_400_000 }; break;
    case 'cancel': delete g.pendingOut[peer]; break;
    case 'accept': e.f = true; e.fr = true; delete g.pendingIn[peer]; break;
    case 'reject': delete g.pendingIn[peer]; break;
    case 'unfriend': e.fr = false; e.f = false; break;
    case 'setPrefs': break;
    default: break;
  }
  const keep = e.f || e.fr;
  if (keep) g.entries[peer] = e;
  else delete g.entries[peer];
  const vals = Object.values(g.entries);
  return {
    ok: true,
    entry: keep ? { f: Boolean(e.f), fr: Boolean(e.fr), ...(typeof e.n === 'string' ? { n: e.n } : {}), ...(typeof e.m === 'boolean' ? { m: e.m } : {}) } : null,
    pendingOut: Boolean(g.pendingOut[peer]),
    pendingIn: Boolean(g.pendingIn[peer]),
    counts: { following: vals.filter((v) => v.f).length, friends: vals.filter((v) => v.fr).length },
  };
}

export async function callFn(name: string, request: unknown): Promise<unknown> {
  if (name === 'socialAction') {
    await wait(700);
    if ((window as unknown as { __FF_FAIL?: boolean }).__FF_FAIL) {
      throw Object.assign(new Error('x'), { code: 'functions/internal', details: { code: 'INTERNAL' } });
    }
    return social(request as { action: string; peerUid: string });
  }
  if (name === 'listUserDirectory') {
    const users = Object.keys(DB)
      .filter((k) => /^users\/[^/]+$/.test(k) && k !== `users/${ME}`)
      .map((k) => DB[k] as Record<string, unknown>)
      .map((u) => ({ uid: u.uid, name: u.name, displayName: u.displayName, pictureUrl: '', role: u.role }));
    return { users };
  }
  return {};
}
