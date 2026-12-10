// PDF 附件列（全站共用）：顯示模式「開啟」、編輯模式「刪除」與上傳中進度。
// 檔案存放與開啟方式由呼叫端決定（onOpen）；本元件不組網址、不碰 Storage。
import './rich-text.css';
import type { JSX } from 'preact';
import { useId } from 'preact/hooks';
import { Button } from '@/ui/Button';
import type { RichFile } from './model';

export interface RichFileListLabels {
  title: string;
  open: string;
  /** 刪除鈕的無障礙名稱，例 name => `刪除 ${name}`。 */
  remove: (name: string) => string;
  /** 上傳鈕字（含份數由呼叫端組），例「上傳 PDF（2/5）」。 */
  add?: string;
}

export interface RichFileListProps {
  files: readonly RichFile[];
  mode: 'view' | 'edit';
  labels: RichFileListLabels;
  uploading?: { name: string; percent: number } | null;
  onOpen?: (file: RichFile) => void;
  onRemove?: (file: RichFile) => void;
  onAdd?: () => void;
  /** 上傳鈕停用（份數滿、送出中）。 */
  addDisabled?: boolean;
  busy?: boolean;
}

/** 位元組 → 「1.8 MB」「640 KB」（KB＝1024，與檔案總管習慣一致）。 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PdfIcon(): JSX.Element {
  return (
    <svg class="rt-pdf__ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
      <path d="M14 2v5h5" />
      <text x="12" y="17.5" text-anchor="middle">PDF</text>
    </svg>
  );
}

export function RichFileList({ files, mode, labels, uploading, onOpen, onRemove, onAdd, addDisabled, busy }: RichFileListProps): JSX.Element | null {
  const uid = useId();
  const editing = mode === 'edit';
  if (!editing && files.length === 0) return null;
  const pct = uploading ? Math.min(100, Math.max(0, Math.round(uploading.percent))) : 0;
  return (
    <div class="rt-files">
      <div class="rt-files__k">{labels.title}</div>
      {files.map((f) => (
        <div class="rt-pdf" key={f.id}>
          <PdfIcon />
          <span class="rt-pdf__n" id={`${uid}-${f.id}`}>{f.name}</span>
          <span class="rt-pdf__s">{formatFileSize(f.size)}</span>
          {editing ? (
            <button type="button" class="rt-pdf__x" aria-label={labels.remove(f.name)} disabled={busy} onClick={() => onRemove?.(f)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          ) : (
            <button type="button" class="rt-pdf__go" aria-describedby={`${uid}-${f.id}`} onClick={() => onOpen?.(f)}>{labels.open}</button>
          )}
        </div>
      ))}
      {uploading ? (
        <div class="rt-pdf is-up" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={uploading.name}>
          <PdfIcon />
          <span class="rt-pdf__n">{uploading.name}</span>
          <span class="rt-pdf__s">{pct}%</span>
          <i class="rt-pdf__bar" style={{ inlineSize: `${pct}%` }} />
        </div>
      ) : null}
      {editing && labels.add ? (
        <Button variant="secondary" size="sm" class="rt-files__add" disabled={addDisabled || busy} onClick={onAdd}>{labels.add}</Button>
      ) : null}
    </div>
  );
}
