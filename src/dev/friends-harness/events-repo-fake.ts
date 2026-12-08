// 截圖台：進行中活動固定 5 場（4 場是關注的人開的、1 場是陌生人），給收件匣「關注的人開團」用。
import type { EventDoc } from '../../features/events/data/types';
import type { EventsRepo } from '../../features/events/data/events-repo';
import { P } from './store';

export * from '../../features/events/data/events-repo';

const NOW = Date.now();
const H = 3600_000;
const DAY = 24 * H;
const when = (ms: number) => {
  const d = new Date(ms + 8 * H);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} 19:00~21:00`;
};

const EVENTS = [
  { id: 'ev1', title: '週六晚場羽球 雙打輪轉', creatorUid: P.mei, creatorName: '小美', status: 'open', createdAt: NOW - 3 * H, date: when(NOW + 2 * DAY) },
  { id: 'ev2', title: '大安森林公園 晨跑 5K', creatorUid: P.coach, creatorName: '陳教練', status: 'open', createdAt: NOW - 9 * H, date: when(NOW + 3 * DAY) },
  { id: 'ev3', title: '信義區室內五人制足球（缺 2 人）', creatorUid: P.mei, creatorName: '小美', status: 'full', createdAt: NOW - 2 * DAY, date: when(NOW + 5 * DAY) },
  { id: 'ev4', title: '新手匹克球體驗', creatorUid: P.kai, creatorName: '凱文', status: 'upcoming', createdAt: NOW - 4 * DAY, date: when(NOW + 6 * DAY) },
  { id: 'ev5', title: '陌生人的團', creatorUid: P.stranger, creatorName: '路人甲', status: 'open', createdAt: NOW - H, date: when(NOW + DAY) },
] as unknown as EventDoc[];

const REPO = {
  loadEventsStatic: async () => [],
  ensureTerminalEventsLoaded: async () => [],
  loadMoreTerminalEvents: async () => 0,
  getSnapshot: () => ({ active: [...EVENTS], terminal: [], activeFromCache: false, terminalAllLoaded: true }),
} as unknown as EventsRepo;

export function getEventsRepo(): EventsRepo {
  return REPO;
}
