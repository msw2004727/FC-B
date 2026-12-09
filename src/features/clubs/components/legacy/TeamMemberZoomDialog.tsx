// 放大成員卡（站長 2026-12-06）：瀏覽模式點成員卡開啟，顯示卡片被省略的完整內容（暱稱、位置與統計、全部小組、完整備註）。
// 只用卡片已有的資料，不另外讀取。Modal 掛在 body（不在 .legacy-ui 裡），樣式放 src/features/clubs/member-zoom.css（不能放 legacy/ 目錄）。
import type { JSX } from 'preact';
import { useRef } from 'preact/hooks';
import type { UserRole } from '@/ui/Avatar';
import { Modal } from '@/ui/Modal';
import { TeamMemberCompStats, type TeamMemberCompView } from './TeamMemberCompStats';
import { HoloLayers, useHoloPointer } from '@/ui/HoloFoil';
import '../../member-zoom.css';

export interface TeamMemberZoomView {
  name: string;
  role: UserRole;
  sectionKey: 'manager' | 'leader' | 'coach' | 'member';
  sectionLabel: string;
  jersey: string;
  lineItems: readonly { text: string; className: string }[];
  /** 用小組 id 當 key：同名小組不會撞 key。 */
  groups: readonly { id: string; name: string }[];
  notes: readonly { label: string; text: string }[];
}

export interface TeamMemberZoomDialogProps {
  view: TeamMemberZoomView;
  /** 賽事數據區（計畫書 v2.1 §5.3）；沒給就不出這一區。 */
  comp?: TeamMemberCompView | null;
  onClose: () => void;
}

export function TeamMemberZoomDialog({ view, comp, onClose }: TeamMemberZoomDialogProps): JSX.Element {
  const cardRef = useRef<HTMLDivElement>(null);
  useHoloPointer(cardRef, { parentZone: true });
  return (
    <Modal open title={view.name} size="sm" class="mz-modal" onClose={onClose}>
      <div ref={cardRef} class={`mz-card holo-host tone-${view.role}`}>
        {view.jersey ? (
          <span class="mz-wm" aria-hidden="true">{view.jersey}</span>
        ) : (
          <span class="mz-wm is-shirt" aria-hidden="true">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M8 3 3.5 5.5 5 10l2-.8V21h10V9.2l2 .8 1.5-4.5L16 3c0 1.7-1.8 3-4 3S8 4.7 8 3Z"></path>
            </svg>
          </span>
        )}
        <div class="mz-role">
          <i class={`mz-dot is-${view.sectionKey}`} aria-hidden="true"></i>
          {view.sectionLabel}
          {view.jersey && <span class="mz-no">{`#${view.jersey}`}</span>}
        </div>
        {view.lineItems.length > 0 && (
          <div class="mz-line">
            {view.lineItems.map((item, idx) => (
              <span key={`${idx}-${item.className}`} class={`mz-line-item ${item.className}`}>{item.text}</span>
            ))}
          </div>
        )}
        {view.groups.length > 0 && (
          <div class="mz-groups">
            {view.groups.map((g) => <span key={g.id} class="mz-group">{g.name}</span>)}
          </div>
        )}
        {view.notes.length > 0 && (
          <div class="mz-notes">
            {view.notes.map((note, idx) => (
              <p key={`${idx}-${note.label}`} class="mz-note">
                {note.label && <span class="mz-note-label">{note.label}</span>}
                {note.text}
              </p>
            ))}
          </div>
        )}
        <HoloLayers />
      </div>
      {comp && <TeamMemberCompStats view={comp} />}
    </Modal>
  );
}
