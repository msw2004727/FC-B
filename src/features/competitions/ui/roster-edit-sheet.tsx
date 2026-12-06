// 名單內編輯（背號第三階段【四】，設計書 7.8）：代表與報隊教練改背號、暱稱、位置、備註。
// 只送有改的鍵；全部沒改不送，顯示「沒有修改任何欄位」。成功後由呼叫端關閉並重讀名單（不自行拼公開文件）。
// 未成年：暱稱停用並說明（後端一律拒 NICKNAME_NOT_ALLOWED）。備註只存 rosterPrivate，本人也看得到；
// 備註現值讀不到時備註欄停用、不送 note 鍵，避免把現值蓋掉。
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Textarea } from '@/ui/Textarea';
import type { CompetitionsT } from '../i18n';
import type { CpUpdateRosterPlayerInput } from '../data/cp-callables';
import type { RosterPublicDoc } from '../data/types';
import { jerseyInputOf } from '../data/jersey';
import { nicknameShapeOk } from '../data/names';
import type { PositionChoice } from '../payload';
import { errorOf, reasonText } from './feedback';
import { POSITION_TEXT_MAX, PositionField } from './fields';

/** 暱稱上限（與後端 ROSTER_NAME_MAX 相同）、備註上限（後端 note 80）。 */
const NICK_MAX = 20;
const NOTE_MAX = 80;

type Field = 'number' | 'nickname' | 'note';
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
      return field === 'nickname' ? { field: 'nickname', text: ct('editBannedNick') } : { field: null, text: reasonText(ct, reason, params) };
    case 'FIELD_FORMAT':
      return { field: field === 'nickname' ? 'nickname' : null, text: reasonText(ct, reason, params) };
    case 'FIELD_LENGTH':
      if (field === 'nickname') return { field: 'nickname', text: ct('editNickLength', { max: NICK_MAX }) };
      if (field === 'note') return { field: 'note', text: ct('editNoteLength', { max: NOTE_MAX }) };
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

export interface RosterEditSheetProps {
  ct: CompetitionsT;
  cid: string;
  player: RosterPublicDoc;
  note: NoteState;
  save: (input: CpUpdateRosterPlayerInput) => Promise<unknown>;
  onClose: () => void;
  /** 送出成功；note 是這次送出的備註（沒送 note 鍵時 undefined）。 */
  onSaved: (note: string | null | undefined) => void;
}

export function RosterEditSheet({ ct, cid, player, note, save, onClose, onSaved }: RosterEditSheetProps): JSX.Element {
  const initPos: PositionChoice = player.position ?? 'none';
  const [number, setNumber] = useState(player.number == null ? '' : String(player.number));
  const [nick, setNick] = useState(player.nickname ?? '');
  const [pos, setPos] = useState<PositionChoice>(initPos);
  const [posText, setPosText] = useState(player.positionText ?? '');
  // 備註讀到之前是 null：讀到後第一次顯示現值，使用者動過才以草稿為準。
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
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
    if (!player.isMinor) {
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
    if (Object.keys(input).length === 2) {
      setError({ field: null, text: ct('editNothing') });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save(input);
      onSaved(input.note);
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
          {player.isMinor ? (
            <Input label={ct('nickname')} value="" disabled hint={ct('editMinorNick')} />
          ) : (
            <Input
              label={ct('nickname')}
              value={nick}
              placeholder={player.originalName ?? player.displayName}
              maxLength={NICK_MAX}
              error={fieldError('nickname')}
              onValueChange={(v) => { setNick(v); setError(null); }}
            />
          )}
        </div>
        <PositionField value={pos} text={posText} onChange={(next, t) => { setPos(next); setPosText(t.slice(0, POSITION_TEXT_MAX)); setError(null); }} />
        <Textarea
          class="cps-tx"
          label={ct('note')}
          value={noteValue}
          maxLength={NOTE_MAX}
          disabled={note.state !== 'ready'}
          hint={note.state === 'failed' ? ct('loadFailed') : ct('noteSelfVisible')}
          error={fieldError('note')}
          onValueChange={(v) => { setNoteDraft(v); setError(null); }}
        />
        {error && error.field === null ? <p class="cps-note cps-warn" role="alert">{error.text}</p> : null}
      </div>
    </BottomSheet>
  );
}
