// 名單內編輯（背號第三階段【四】，設計書 7.8）：代表、該俱樂部教練、主辦、協辦、管理員改背號、暱稱、位置、備註（站長 12-09）。
// 只送有改的鍵；全部沒改不送，顯示「沒有修改任何欄位」。成功後由呼叫端關閉並重讀名單（不自行拼公開文件）。
// 未成年也可設暱稱（站長 12-09，取代原本停用）。備註只存 rosterPrivate，本人也看得到；
// 備註現值讀不到時備註欄停用、不送 note 鍵，避免把現值蓋掉。
// 補資料（站長 12-09）：批量加入的球員，在這裡看到要留意什麼，並補真實姓名與監護人同意（後端只收批量加入的列）。
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { Textarea } from '@/ui/Textarea';
import type { CompetitionsT } from '../i18n';
import type { CpBulkAttn, CpUpdateRosterPlayerInput } from '../data/cp-callables';
import type { RosterPublicDoc } from '../data/types';
import { jerseyInputOf } from '../data/jersey';
import { nicknameShapeOk } from '../data/names';
import type { PositionChoice } from '../payload';
import { bulkAttnTag } from './bulk-result';
import { errorOf, reasonText } from './feedback';
import { POSITION_TEXT_MAX, PositionField } from './fields';

/** 暱稱上限（與後端 ROSTER_NAME_MAX 相同）、備註上限（後端 note 80）。 */
const NICK_MAX = 20;
const NOTE_MAX = 80;
/** 真名上限（與後端 updateRosterPlayer realName 1..40 相同）。 */
const REAL_MAX = 40;

type Field = 'number' | 'nickname' | 'note' | 'realName';
type EditError = { field: Field | null; text: string };

/** 備註現值：讀取中、讀不到、或已讀到（null＝沒有備註）。 */
export type NoteState = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; note: string | null };

function codePoints(value: string): number {
  return [...value].length;
}

/** 後端錯誤碼 → 畫面文案與欄位（設計書 7.8；另加 FIELD_LENGTH）。 */
export function editErrorOf(ct: CompetitionsT, reason: string, params: Record<string, unknown>): EditError {
  const field = params.field;
  switch (reason) {
    case 'NUMBER_TAKEN':
      return { field: 'number', text: reasonText(ct, reason, params) };
    case 'FIELD_RANGE':
      return { field: 'number', text: ct('jerseyRange') };
    case 'NICKNAME_NOT_ALLOWED':
      return { field: 'nickname', text: ct('editMinorNick') };
    case 'BANNED_WORD':
      if (field === 'nickname') return { field: 'nickname', text: ct('editBannedNick') };
      return { field: field === 'realName' ? 'realName' : null, text: reasonText(ct, reason, params) };
    case 'FIELD_FORMAT':
      return { field: field === 'nickname' ? 'nickname' : field === 'realName' ? 'realName' : null, text: reasonText(ct, reason, params) };
    case 'REAL_NAME_REQUIRED':
      return { field: 'realName', text: reasonText(ct, reason, params) };
    case 'FIELD_LENGTH':
      if (field === 'nickname') return { field: 'nickname', text: ct('editNickLength', { max: NICK_MAX }) };
      if (field === 'note') return { field: 'note', text: ct('editNoteLength', { max: NOTE_MAX }) };
      if (field === 'realName') return { field: 'realName', text: reasonText(ct, reason, params) };
      return { field: null, text: reasonText(ct, reason, params) };
    case 'NOT_CLUB_REP':
    case 'NOT_ENTRY_MANAGER':
      return { field: null, text: ct('editNoPermission') };
    case 'ROSTERS_LOCKED':
    case 'COMPETITION_STARTED':
      return { field: null, text: ct('editLocked') };
    case 'NOTHING_TO_UPDATE':
      return { field: null, text: ct('editNothing') };
    case 'PLAYER_NOT_FOUND':
      return { field: null, text: ct('editNotFound') };
    default:
      return { field: null, text: reasonText(ct, reason, params) };
  }
}

/** 補資料需求（呼叫端從本隊私密欄算）：要留意的地方、組別年齡範圍、要不要真名欄與監護人同意。 */
export interface RosterFill {
  attn: CpBulkAttn[];
  range: string | null;
  realName: boolean;
  consent: boolean;
}

export interface RosterEditSheetProps {
  ct: CompetitionsT;
  cid: string;
  player: RosterPublicDoc;
  note: NoteState;
  /** 省略＝沒有補資料需求（或私密欄還沒讀到）。 */
  fill?: RosterFill;
  save: (input: CpUpdateRosterPlayerInput) => Promise<unknown>;
  onClose: () => void;
  /** 讀不到私密欄的編輯者（只靠俱樂部教練身分，Rules 不給讀 rosterPrivate）：不顯示備註欄、不送 note。 */
  hideNote?: boolean;
  /** 送出成功；note 是這次送出的備註（沒送 note 鍵時 undefined）；filled＝這次有補真名或監護人同意。 */
  onSaved: (note: string | null | undefined, filled: boolean) => void;
}

/** 編輯彈窗裡的改善方式：人已經在彈窗裡，直接說要補什麼（顧問 §3.1543 R3；結果彈窗仍用 BULK_ATTN_FIX）。 */
const FILL_FIX: Record<CpBulkAttn, string> = {
  minor: 'fillDoMinor',
  birthdayMissing: 'fillDoBirthday',
  ageMismatch: 'bulkAttnFixAge',
  realName: 'fillDoRealName',
  noName: 'fillDoNoName',
};

export function RosterEditSheet({ ct, cid, player, note, fill, save, onClose, onSaved, hideNote = false }: RosterEditSheetProps): JSX.Element {
  const initPos: PositionChoice = player.position ?? 'none';
  const [number, setNumber] = useState(player.number == null ? '' : String(player.number));
  const [nick, setNick] = useState(player.nickname ?? '');
  const [pos, setPos] = useState<PositionChoice>(initPos);
  const [posText, setPosText] = useState(player.positionText ?? '');
  // 備註讀到之前是 null：讀到後第一次顯示現值，使用者動過才以草稿為準。
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [realName, setRealName] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<EditError | null>(null);
  const [busy, setBusy] = useState(false);
  const noteValue = noteDraft ?? (note.state === 'ready' ? note.note ?? '' : '');

  function fieldError(field: Field): string | undefined {
    return error?.field === field ? error.text : undefined;
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const input: CpUpdateRosterPlayerInput = { cid, plId: player.id };
    const parsed = jerseyInputOf(number);
    if (parsed === 'bad') {
      setError({ field: 'number', text: ct('jerseyRange') });
      return;
    }
    if (parsed !== player.number) input.number = parsed;
    const trimmed = nick.trim();
    if (trimmed !== (player.nickname ?? '')) {
      if (trimmed && !nicknameShapeOk(trimmed)) {
        setError({ field: 'nickname', text: ct('nicknameShape') });
        return;
      }
      if (codePoints(trimmed) > NICK_MAX) {
        setError({ field: 'nickname', text: ct('editNickLength', { max: NICK_MAX }) });
        return;
      }
      input.nickname = trimmed || null;
    }
    const text = posText.trim();
    if (pos !== initPos || (pos === 'custom' && text !== (player.positionText ?? ''))) {
      if (pos === 'custom') {
        const len = codePoints(text);
        if (len < 1 || len > POSITION_TEXT_MAX) {
          setError({ field: null, text: reasonText(ct, 'FIELD_LENGTH', { min: 1, max: POSITION_TEXT_MAX }) });
          return;
        }
        input.position = 'custom';
        input.positionText = text;
      } else {
        input.position = pos === 'none' ? null : pos;
      }
    }
    if (note.state === 'ready' && noteDraft !== null) {
      // 與後端 cleanLine 同序：NFKC → 去控制字元（含換行）→ 壓空白 → 去頭尾；送出與寫回快取的都是這個值。
      const nextNote = noteDraft.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim();
      if (nextNote !== (note.note ?? '')) {
        if (codePoints(nextNote) > NOTE_MAX) {
          setError({ field: 'note', text: ct('editNoteLength', { max: NOTE_MAX }) });
          return;
        }
        input.note = nextNote || null;
      }
    }
    const real = realName.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (fill?.realName && real) {
      if (codePoints(real) > REAL_MAX) {
        setError({ field: 'realName', text: reasonText(ct, 'FIELD_LENGTH', { min: 1, max: REAL_MAX }) });
        return;
      }
      input.realName = real;
    }
    if (fill?.consent && consent) {
      if (fill.realName && !real) {
        setError({ field: 'realName', text: reasonText(ct, 'REAL_NAME_REQUIRED', {}) });
        return;
      }
      input.guardianConsent = true;
    }
    if (Object.keys(input).length === 2) {
      setError({ field: null, text: ct('editNothing') });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save(input);
      onSaved(input.note, input.realName !== undefined || input.guardianConsent === true);
    } catch (err) {
      const info = errorOf(err);
      setError(editErrorOf(ct, info.reason, info.params));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open
      class="d2-panel"
      title={ct('editPlayer')}
      busy={busy}
      onClose={onClose}
      footer={(
        <div class="cps-footer">
          <Button variant="secondary" onClick={onClose}>{ct('cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => { void submit(); }}>{ct('save')}</Button>
        </div>
      )}
    >
      <div class="cps-sheet-body" data-roster-edit>
        {fill && fill.attn.length > 0 ? (
          <div class="cps-attn__i" data-roster-fill>
            {fill.attn.map((code) => <span key={`t-${code}`} class="cps-attn__tag">{bulkAttnTag(ct, code, fill.range)}</span>)}
            {fill.attn.map((code) => <p key={`f-${code}`} class="cps-attn__do">{ct(code === 'minor' && !fill.realName ? 'fillDoConsent' : FILL_FIX[code])}</p>)}
          </div>
        ) : null}
        {fill?.realName ? (
          <Input
            label={ct('fillRealName')}
            value={realName}
            maxLength={REAL_MAX}
            hint={player.isMinor && !player.nickname ? ct('fillHint') : undefined}
            error={fieldError('realName')}
            onValueChange={(v) => { setRealName(v); setError(null); }}
          />
        ) : null}
        {fill?.consent ? <Checkbox label={ct('guardianConsent')} checked={consent} onCheckedChange={(v) => { setConsent(v); setError(null); }} /> : null}
        <div class="cps-grid-nn">
          <Input
            label={ct('number')}
            type="number"
            value={number}
            min={0}
            max={999}
            placeholder="—"
            error={fieldError('number')}
            onValueChange={(v) => { setNumber(v); setError(null); }}
          />
          <Input
            label={ct('nickname')}
            value={nick}
            placeholder={player.originalName ?? player.displayName}
            maxLength={NICK_MAX}
            error={fieldError('nickname')}
            onValueChange={(v) => { setNick(v); setError(null); }}
          />
        </div>
        <PositionField value={pos} text={posText} onChange={(next, t) => { setPos(next); setPosText(t.slice(0, POSITION_TEXT_MAX)); setError(null); }} />
        {hideNote ? null : <Textarea
          class="cps-tx"
          label={ct('note')}
          value={noteValue}
          maxLength={NOTE_MAX}
          disabled={note.state !== 'ready'}
          hint={note.state === 'failed' ? ct('loadFailed') : ct('noteSelfVisible')}
          error={fieldError('note')}
          onValueChange={(v) => { setNoteDraft(v); setError(null); }}
        />}
        {error && error.field === null ? <p class="cps-note cps-warn" role="alert">{error.text}</p> : null}
      </div>
    </BottomSheet>
  );
}
