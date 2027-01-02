import { taipeiParts } from '@/core/taipei-time';
import { LINE_SHARE_ORIGIN } from '@/ui/mini-app-share-url';
import { presetCountOf } from './visibility';

type PickerMessages = Parameters<
  typeof import('@line/liff').default.shareTargetPicker
>[0];
type FlexMessage = Extract<PickerMessages[number], { type: 'flex' }>;
type Bubble = Extract<FlexMessage['contents'], { type: 'bubble' }>;
type Box = NonNullable<Bubble['body']>;

export interface ShareEvent {
  appOnly?: boolean;
  id?: string;
  title?: string;
  date?: string;
  location?: string;
  type?: string;
  sportTag?: string;
  sport?: string;
  feeEnabled?: boolean;
  fee?: number;
  max?: number;
  current?: number;
  /** 團主平台外已約好的人數，只加在顯示的人數上。 */
  presetCount?: unknown;
  notes?: string;
  externalUrl?: string;
  shareImageUrl?: unknown;
  shareImage?: unknown;
  ogImageUrl?: unknown;
  ogImage?: unknown;
  socialImageUrl?: unknown;
  socialImage?: unknown;
  imageVariants?: { cover?: string };
  coverImage?: unknown;
  cover?: unknown;
  image?: unknown;
  teamSplit?: unknown;
}

export interface ShareRegistration {
  status?: string;
  // 分隊重置後為 null（A _tsTeamKeyUpdatePayload）。
  teamKey?: string | null;
}

export interface ShareBuilderContext {
  registrations?: readonly ShareRegistration[];
  /** 分享當下時間（毫秒）；名額以這個時間點為準，未給時用現在。 */
  sharedAt?: number;
}

// 站長 2026-11-06：分享模板的「熱度」（推估形容詞）改為實際名額，並註明是分享當下的數字（分享後不會自動更新）。
export function buildShareCapacityText(event: ShareEvent, sharedAt: number = Date.now()): string | null {
  // 外部連結活動沒有站內名額（A 建立時 max／current 都是 0），不顯示。
  if (event.type === 'external') return null;
  const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const hasCurrent = isCount(event.current);
  const max = isCount(event.max) ? Math.floor(event.max) : 0;
  const hasMax = max > 0;
  if (!hasCurrent && !hasMax) return null;
  const count = hasCurrent ? Math.max(0, Math.floor(event.current as number)) : 0;
  // 已有人數一起算進「已報／總人數」；是否額滿仍看平台名額。
  const preset = presetCountOf(event);
  const body = !hasMax
    ? `已報 ${count + preset} 人`
    : count >= max
      ? `已額滿 ${count + preset}／${max + preset} 人`
      : `已報 ${count + preset}／${max + preset} 人`;
  const t = taipeiParts(sharedAt);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${body}（${pad(t.month)}/${pad(t.day)} ${pad(t.hour)}:${pad(t.minute)} 分享時）`;
}

// 照 A js/config.js#SPORT_ICON_EMOJI（Flex 訊息用 emoji；PM 依 A 原檔補齊）。
const SPORT_ICON_EMOJI: Readonly<Record<string, string>> = {
  football: '⚽',
  basketball: '🏀',
  escape_room: '🧠',
  esports: '🎮',
  baseball_softball: '⚾',
  volleyball: '🏐',
  table_tennis: '🏓',
  tennis: '🎾',
  badminton: '🏸',
  hiking: '🥾',
  running: '🏃',
  cycling: '🚴',
  motorcycle: '🏍️',
  skateboard: '🛹',
  dance: '💃',
  yoga: '🧘',
  martial_arts: '🥋',
  restaurant: '🍽️',
  pickleball: '🏓',
  dodgeball: '🤾',
  other: '+',
};

const TYPE_COLORS: Readonly<Record<string, string>> = {
  play: '#7c3aed',
  friendly: '#0d9488',
  camp: '#ec4899',
  watch: '#f59e0b',
  course: '#0284c7',
};

const TYPE_LABELS: Readonly<Record<string, string>> = {
  play: 'PLAY',
  friendly: '友誼',
  camp: '教學',
  watch: '觀賽',
  course: '課程',
};

// 網域讀 @/ui/mini-app-share-url 的 LINE_SHARE_ORIGIN（全站唯一設定值，要換網域只改那一行）。
// LIFF ID 是公開 client 識別碼，不是秘密（R-CTX-003）。
const MINI_APP_BASE_URL = `${LINE_SHARE_ORIGIN}/2009525300-AuPGQ0sh`;

function miniAppBaseUrl(): string {
  return MINI_APP_BASE_URL;
}

export function buildEventLiffUrl(eventId: string): string {
  return miniAppBaseUrl() + '?event=' + encodeURIComponent(String(eventId || '').trim());
}

export function buildShareUrl(paramKey: string, paramValue: string): string {
  return miniAppBaseUrl() + '?' + paramKey + '='
    + encodeURIComponent(String(paramValue || '').trim());
}

export function getEventShareVersion(): string {
  return '20260707';
}

/** card＝分享縮圖的圖片編號（event-share-card.ts）；不給就用原本的預覽圖。 */
export function buildEventShareOgUrl(eventId: string, card = ''): string {
  const version = encodeURIComponent(String(getEventShareVersion() || '20260707').trim());
  const suffix = (version ? '?v=' + version : '') + (card ? '&card=' + encodeURIComponent(card) : '');
  return 'https://toosterx.com/event-share/'
    + encodeURIComponent(String(eventId || '').trim()) + suffix;
}

const ALT_TEXT_MAX = 400;

// 照 A _buildEventShareAltText，保留 UTF-16 長度判斷與碼點截斷方式。
function truncateAltText(text: string): string {
  return text.length > 400 ? Array.from(text).slice(0, 397).join('') + '...' : text;
}

/** 依 UTF-16 長度截短，不切斷表情符號。 */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = '';
  for (const char of text) {
    if (out.length + char.length > max - 3) break;
    out += char;
  }
  return max >= 3 ? out + '...' : '';
}

export function buildEventShareAltText(
  event: ShareEvent,
  liffUrl: string,
  sharedAt: number = Date.now(),
): string {
  const capacity = buildShareCapacityText(event, sharedAt);
  const compose = (title: string, location: string): string => [
    ...(event.appOnly === true ? ['<🔒APP專屬活動>'] : []),
    '＜' + title + '＞',
    '日期：' + (event.date || ''),
    '地點：' + location,
    ...(capacity ? ['名額：' + capacity] : []),
  ].join('\n');
  const title = event.title || '';
  const location = event.location || '';
  // 網址在最後一行：太長時截標題與地點，網址一定完整（原本從尾端截，會把網址切斷）。
  const bodyMax = Math.max(0, ALT_TEXT_MAX - liffUrl.length - 1);
  let body = compose(title, location);
  if (body.length > bodyMax) {
    const room = Math.max(0, bodyMax - compose('', '').length);
    const half = Math.floor(room / 2);
    const titleMax = Math.max(half, room - location.length);
    const shortTitle = clip(title, titleMax);
    body = clip(compose(shortTitle, clip(location, room - shortTitle.length)), bodyMax);
  }
  return body + '\n' + liffUrl;
}

export function sanitizeEventShareImageUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : '';
}

export function getEventSportShareImageUrl(sportTag: unknown): string {
  const version = getEventShareVersion();
  const images: Readonly<Record<string, string>> = {
    football: 'https://toosterx.com/assets/og/sports/football.jpg?v=' + version,
    basketball: 'https://toosterx.com/assets/og/sports/basketball.jpg?v=' + version,
    pickleball: 'https://toosterx.com/assets/og/sports/pickleball.jpg?v=' + version,
    dodgeball: 'https://toosterx.com/assets/og/sports/dodgeball.jpg?v=' + version,
  };
  return images[String(sportTag || '').trim().toLowerCase()] || '';
}

/** 活動自己指定的分享圖（不含運動類別圖與封面）；沒有就回空字串。 */
export function getExplicitShareImageUrl(event: ShareEvent): string {
  return sanitizeEventShareImageUrl(
    event.shareImageUrl || event.shareImage || event.ogImageUrl
    || event.ogImage || event.socialImageUrl || event.socialImage,
  );
}

export function getEventShareImageUrl(event: ShareEvent): string {
  const explicit = getExplicitShareImageUrl(event);
  if (explicit) return explicit;
  const sportImage = getEventSportShareImageUrl(event.sportTag || event.sport);
  if (sportImage) return sportImage;
  return sanitizeEventShareImageUrl(
    event.imageVariants?.cover || event.coverImage || event.cover || event.image,
  );
}

export function buildFlexInfoRow(label: string, value: string): Box {
  return {
    type: 'box',
    layout: 'horizontal',
    contents: [
      { type: 'text', text: label, size: 'sm', color: '#888888', flex: 2 },
      { type: 'text', text: value, size: 'sm', color: '#333333', flex: 5, wrap: true },
    ],
  };
}

function teamSplitText(
  raw: unknown,
  registrations: readonly ShareRegistration[],
): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const split = raw as Record<string, unknown>;
  if (!split.enabled || !Array.isArray(split.teams)) return null;

  const teams: Array<{ key: string; name: string }> = [];
  for (const value of split.teams as unknown[]) {
    if (!value || typeof value !== 'object') continue;
    const team = value as Record<string, unknown>;
    if (typeof team.key !== 'string') continue;
    teams.push({
      key: team.key,
      name: typeof team.name === 'string' ? team.name : '',
    });
  }
  const validKeys = new Set(teams.map((team) => team.key));
  const counts = new Map<string, number>(teams.map((team) => [team.key, 0]));
  for (const registration of registrations) {
    if (
      registration.status === 'confirmed'
      && registration.teamKey
      && validKeys.has(registration.teamKey)
    ) {
      counts.set(registration.teamKey, (counts.get(registration.teamKey) || 0) + 1);
    }
  }
  return teams.map((team) => `${team.name || team.key} ${counts.get(team.key) || 0}`)
    .join(' vs ');
}

// 照 A _buildEventFlexMessage／_buildExternalEventFlexMessage。
function buildBubble(
  event: ShareEvent,
  url: string,
  external: boolean,
  context: ShareBuilderContext,
): Bubble {
  const sportEmoji = SPORT_ICON_EMOJI[event.sportTag || ''] || '⚽';
  const typeColor = external ? '#6b7280' : TYPE_COLORS[event.type || ''] || '#7c3aed';
  const typeLabel = external ? '外部活動' : TYPE_LABELS[event.type || ''] || 'PLAY';

  const contents: Box['contents'] = [
    ...(event.appOnly === true ? [{
      type: 'box', layout: 'vertical', backgroundColor: '#FFDA90', cornerRadius: '6px',
      paddingAll: '5px', width: '110px', margin: 'sm',
      contents: [{ type: 'text', text: '<APP專屬>', weight: 'bold', size: 'sm', align: 'center', color: '#502E09' }],
    } satisfies Box] : []),
    {
      type: 'box',
      layout: 'horizontal',
      contents: [{
        type: 'text',
        text: sportEmoji + ' ' + typeLabel,
        size: 'xs',
        color: '#ffffff',
        weight: 'bold',
        align: 'center',
        gravity: 'center',
      }],
      backgroundColor: typeColor,
      cornerRadius: '12px',
      paddingAll: '4px',
      paddingStart: '10px',
      paddingEnd: '10px',
      width: external ? '110px' : '90px',
    },
    {
      type: 'text',
      text: event.title || '活動',
      weight: 'bold',
      size: 'lg',
      wrap: true,
      maxLines: 2,
      margin: 'md',
    },
  ];

  const info: Box['contents'] = [];
  if (event.date) info.push(buildFlexInfoRow('日期', event.date));
  if (event.location) info.push(buildFlexInfoRow('地點', event.location));
  if (!external) {
    const capacity = buildShareCapacityText(event, context.sharedAt);
    if (capacity) info.push(buildFlexInfoRow('名額', capacity));
    if (event.feeEnabled && (event.fee || 0) > 0) {
      info.push(buildFlexInfoRow('費用', '$' + event.fee));
    }
    const splitText = teamSplitText(event.teamSplit, context.registrations || []);
    if (splitText !== null) info.push(buildFlexInfoRow('分隊', splitText));
  }
  if (info.length > 0) {
    contents.push({
      type: 'box',
      layout: 'vertical',
      contents: info,
      margin: 'lg',
      spacing: 'sm',
    });
  }

  const bubble: Bubble = {
    type: 'bubble',
    size: 'mega',
    body: {
      type: 'box',
      layout: 'vertical',
      contents,
      paddingAll: '16px',
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [{
        type: 'button',
        style: 'primary',
        color: typeColor,
        action: {
          type: 'uri',
          label: external || event.appOnly === true ? '查看活動' : '立即報名',
          uri: url,
        },
        height: 'sm',
      }],
      paddingAll: '12px',
    },
  };
  const image = getEventShareImageUrl(event);
  if (image) {
    bubble.hero = {
      type: 'image',
      url: image,
      size: 'full',
      aspectRatio: '20:13',
      aspectMode: 'cover',
    };
  }
  return bubble;
}

export function buildEventFlexMessage(
  event: ShareEvent,
  liffUrl: string,
  context: ShareBuilderContext = {},
): Bubble {
  return buildBubble(event, liffUrl, false, context);
}

export function buildExternalEventShareAltText(
  event: ShareEvent,
  urlOverride?: string,
): string {
  const lines = ['＜' + (event.title || '') + '＞', '日期：' + (event.date || '')];
  if (event.location) lines.push('地點：' + event.location);
  const url = urlOverride
    || (event.id ? miniAppBaseUrl() + '?event=' + event.id : event.externalUrl || '');
  lines.push('連結：' + url);
  return truncateAltText(lines.join('\n'));
}

export function buildExternalEventFlexMessage(event: ShareEvent): Bubble {
  const url = event.id
    ? miniAppBaseUrl() + '?event=' + event.id
    : event.externalUrl || 'https://example.com';
  return buildBubble(event, url, true, {});
}
