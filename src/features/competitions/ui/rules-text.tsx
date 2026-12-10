// 賽事規則頁的「補充規則」卡（FC-B 前端）：唯讀文字＋PDF 附件；主辦可就地編輯。
// 讀取：competition.rulesTextAt != null 時才讀 texts/rules（沒有就視為沒有內容、不呼叫）。
// 編輯器只能動態載入（loadRichTextEditor）；本檔不得靜態 import @/ui/rich-text/editor/*。
// 文件不可信：顯示端過 viewRichDoc 過濾；貼上編輯器由它自己把關。
import type { ComponentType, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { appConfirm } from '@/ui/AppConfirm';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';
import { openExternal } from '@/core/open-external';
import {
  loadRichTextEditor,
  RichFileList,
  RichTextView,
  viewRichDoc,
  type RichDoc,
  type RichFile,
  type RichFileListLabels,
  type RichIssue,
} from '@/ui/rich-text';
import type { RichEditorLabels, RichTextEditorProps } from '@/ui/rich-text/editor/RichTextEditor';
import { CpCallError } from '../data/cp-callables';
import { RULES_FILES_MAX, RULES_PDF_MAX_BYTES, rulesFileUrl } from '../data/rules-pdf-upload';
import type { CompetitionDoc, RulesFile, RulesTextDoc } from '../data/types';
import type { CpInjectedEnv } from '../env';
import type { CompetitionsT } from '../i18n';
import { CpError, errorOf } from './feedback';
import { CpCard } from './shell';

function formatUpdatedAt(ms: number): string {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(ms);
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${month}/${day}`;
}

/**
 * 補充規則卡。沒有內容且不能編輯時回 null（整張卡不出現）。
 * 有內容時顯示文字＋PDF 附件；主辦可進編輯（文字、上傳 PDF、移除 PDF）。
 */
export function RulesTextCard({
  ct,
  env,
  cid,
  competition,
  canEdit,
}: {
  ct: CompetitionsT;
  env: CpInjectedEnv;
  cid: string;
  competition: CompetitionDoc;
  canEdit: boolean;
}): JSX.Element | null {
  const hasRemote = competition.rulesTextAt != null;
  const [doc, setDoc] = useState<unknown>(null);
  const [files, setFiles] = useState<RulesFile[]>([]);
  const [rev, setRev] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(hasRemote);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RichDoc | null>(null);
  const [issue, setIssue] = useState<RichIssue | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ reason: string; params: Record<string, unknown> } | null>(null);
  const [uploading, setUploading] = useState<{ name: string; percent: number } | null>(null);
  const [EditorCmp, setEditorCmp] = useState<ComponentType<RichTextEditorProps> | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  // 載入最新版本後換一個值，讓編輯器用最新內容重掛（編輯器只在掛上時讀 initial）。
  const [editorKey, setEditorKey] = useState(0);
  const fileInput = useRef<HTMLInputElement | null>(null);
  // 編輯中不因頁面重讀而換掉 rev／內容，避免草稿被下一次儲存默默蓋掉別人的版本；要換用「載入最新版本」。
  const editingRef = useRef(false);
  // 刪除確認框開著時：擋住重按 X（雙擊或鍵盤）與上傳，避免第二個請求帶舊 rev 並行
  const confirmingRef = useRef(false);
  editingRef.current = editing;
  const { route } = useLocation();

  // 讀取：只有 competition.rulesTextAt != null 時才打一次 getRulesText。
  useEffect(() => {
    if (editingRef.current) return undefined;
    if (!hasRemote) {
      setLoading(false);
      setDoc(null);
      setFiles([]);
      setRev(0);
      setUpdatedAt(null);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const data: RulesTextDoc | null = await env.repo.getRulesText(cid);
        if (!alive) return;
        setDoc(data ? data.doc : null);
        setFiles(data ? data.files : []);
        setRev(data ? data.rev : 0);
        setUpdatedAt(data ? data.updatedAt : null);
      } catch {
        if (alive) setFailed(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [cid, competition.rulesTextAt, env.repo, tick, hasRemote]);

  // 編輯器動態載入（不得靜態 import）。
  useEffect(() => {
    if (!editing) return undefined;
    if (EditorCmp) return undefined;
    let alive = true;
    setEditorLoading(true);
    void (async () => {
      try {
        const mod = await loadRichTextEditor();
        if (alive) setEditorCmp(() => mod.default);
      } catch {
        if (!alive) return;
        toast.show({ message: ct('rtEditorFailed'), tone: 'error' });
        setEditing(false);
      } finally {
        if (alive) setEditorLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [editing, EditorCmp, ct]);

  const viewDoc = viewRichDoc(doc);
  const hasContent = viewDoc != null || files.length > 0;

  function startEdit(): void {
    setDraft(viewDoc);
    setIssue(null);
    setDirty(false);
    setError(null);
    setEditing(true);
  }

  function cancel(): void {
    setEditing(false);
    // 編輯中略過的重讀在這裡補做，畫面回到伺服器上的最新內容與 rev。
    if (hasRemote) setTick((n) => n + 1);
    setError(null);
    setIssue(null);
    setDirty(false);
  }

  async function save(): Promise<void> {
    if (busy || issue != null || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      const res = await env.actions.setRulesText({ cid, doc: draft, expectedRev: rev });
      toast.show({ message: ct('rtSaved') });
      setDoc(draft);
      setRev(res.rev);
      setUpdatedAt(Date.now());
      setEditing(false);
      setDirty(false);
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  // 版本衝突：先確認會捨棄目前的修改，再重讀最新的內容、附件與 rev，編輯器用最新內容重開。
  async function reloadLatest(): Promise<void> {
    if (busy) return;
    if (dirty) {
      const ok = await appConfirm(ct('rtReloadConfirm'), { okText: ct('rtReloadLatest') });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const data: RulesTextDoc | null = await env.repo.getRulesText(cid);
      const latest = data ? data.doc : null;
      setDoc(latest);
      setFiles(data ? data.files : []);
      setRev(data ? data.rev : 0);
      setUpdatedAt(data ? data.updatedAt : null);
      setDraft(viewRichDoc(latest));
      setIssue(null);
      setDirty(false);
      setEditorKey((n) => n + 1);
      setError(null);
    } catch {
      toast.show({ message: ct('rtLoadFailed'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  function pickFile(): void {
    if (confirmingRef.current) return;
    fileInput.current?.click();
  }

  async function onFilePicked(event: JSX.TargetedEvent<HTMLInputElement, Event>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || confirmingRef.current) return;
    const lower = file.name.toLowerCase();
    if (file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
      toast.show({ message: ct('rtPdfType'), tone: 'error' });
      return;
    }
    if (file.size > RULES_PDF_MAX_BYTES) {
      toast.show({ message: ct('rtPdfSize'), tone: 'error' });
      return;
    }
    const uid = env.actor.uid;
    if (!uid) return;
    setBusy(true);
    setError(null);
    setUploading({ name: file.name, percent: 0 });
    try {
      const up = env.rulesPdfUpload ?? (await import('../data/rules-pdf-upload')).uploadRulesPdf;
      const { bucket, tmpPath } = await up(uid, file, (p) => setUploading({ name: file.name, percent: p }));
      const res = await env.actions.addRulesFile({ cid, bucket, tmpPath, name: file.name, expectedRev: rev });
      setFiles([...files, { ...res.file, bucket }]);
      setRev(res.rev);
      setUpdatedAt(Date.now());
    } catch (err) {
      if (err instanceof CpCallError) {
        setError(errorOf(err));
      } else {
        toast.show({ message: ct('rtUploadFailed'), tone: 'error' });
      }
    } finally {
      setBusy(false);
      setUploading(null);
    }
  }

  async function removeFile(f: RichFile): Promise<void> {
    if (busy || confirmingRef.current) return;
    // 刪除附件無法復原：先確認（站長 12-10 按鈕選「要加確認視窗」）
    confirmingRef.current = true;
    let ok = false;
    try {
      ok = await appConfirm(ct('rtRemoveConfirm', { name: f.name }), { okText: ct('rtRemoveOk'), danger: true });
    } finally {
      confirmingRef.current = false;
    }
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await env.actions.removeRulesFile({ cid, fileId: f.id, expectedRev: rev });
      setFiles(files.filter((row) => row.id !== f.id));
      setRev(res.rev);
      setUpdatedAt(Date.now());
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <CpCard>
        <PageSpinner />
      </CpCard>
    );
  }

  if (failed) {
    return (
      <CpCard>
        <p class="cps-note">{ct('rtLoadFailed')}</p>
        <Button variant="ghost" size="sm" onClick={() => setTick((n) => n + 1)}>{ct('retry')}</Button>
      </CpCard>
    );
  }

  const fileLabels: RichFileListLabels = {
    title: ct('rtFiles'),
    open: ct('rtOpen'),
    remove: (n: string) => ct('rtRemove', { name: n }),
  };

  // 沒有內容：觀眾整張卡不出現；主辦看得到新增鈕。
  if (!hasContent && !editing) {
    if (!canEdit) return null;
    return (
      <CpCard>
        <div class="cps-head-row">
          <h2 class="cps-h">{ct('rtTitle')}</h2>
        </div>
        <div class="cps-actions">
          <Button variant="secondary" onClick={startEdit}>{ct('rtAdd')}</Button>
        </div>
      </CpCard>
    );
  }

  // 編輯。
  if (editing) {
    if (editorLoading || !EditorCmp) {
      return (
        <CpCard>
          <PageSpinner />
        </CpCard>
      );
    }
    const editorLabels: RichEditorLabels = {
      area: ct('rteArea'),
      toolbar: ct('rteToolbar'),
      size: ct('rteSize'),
      heading: ct('rteHeading'),
      sizeLarge: ct('rteSizeLarge'),
      sizeNormal: ct('rteSizeNormal'),
      sizeSmall: ct('rteSizeSmall'),
      bold: ct('rteBold'),
      italic: ct('rteItalic'),
      color: ct('rteColor'),
      textColor: ct('rteTextColor'),
      bgColor: ct('rteBgColor'),
      colors: {
        none: ct('rteColorNone'),
        red: ct('rteColorRed'),
        orange: ct('rteColorOrange'),
        green: ct('rteColorGreen'),
        blue: ct('rteColorBlue'),
        muted: ct('rteColorMuted'),
      },
      noBg: ct('rteNoBg'),
      link: ct('rteLink'),
      linkUrl: ct('rteLinkUrl'),
      linkText: ct('rteLinkText'),
      image: ct('rteImage'),
      imageWord: ct('rteImageWord'),
      imageUrl: ct('rteImageUrl'),
      mention: ct('rteMention'),
      mentionEmpty: ct('rteMentionEmpty'),
      list: ct('rteList'),
      insert: ct('rteInsert'),
      cancel: ct('cancel'),
      urlInvalid: ct('rteUrlInvalid'),
    };
    const mention = env.clubSearch ?? (async (q: string) => (await import('../data/club-search')).searchClubs(q));
    const Editor = EditorCmp;
    return (
      <CpCard>
        <div class="cps-sheet-body" data-cp-rules-text-editor="">
          <h2 class="cps-h">{ct('rtTitle')}</h2>
          <Editor
            key={editorKey}
            initial={viewDoc}
            labels={editorLabels}
            mentionSource={mention}
            disabled={busy}
            onChange={(d, _n, i) => {
              setDraft(d);
              setIssue(i);
              setDirty(true);
            }}
          />
          <RichFileList
            files={files}
            mode="edit"
            labels={{ ...fileLabels, add: ct('rtUpload', { n: files.length }) }}
            uploading={uploading}
            onRemove={(f) => { void removeFile(f); }}
            onAdd={pickFile}
            addDisabled={files.length >= RULES_FILES_MAX || busy}
            busy={busy}
          />
          <input
            type="file"
            accept="application/pdf,.pdf"
            hidden
            ref={fileInput}
            onChange={(event) => { void onFilePicked(event); }}
          />
          {issue ? (
            <CpError
              reason={issue.reason}
              params={{ field: issue.field, ...(issue.kind ? { kind: issue.kind } : {}) }}
            />
          ) : null}
          {error ? <CpError reason={error.reason} params={error.params} /> : null}
          {error?.reason === 'REV_CONFLICT' ? (
            <div class="cps-actions">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => { void reloadLatest(); }}>{ct('rtReloadLatest')}</Button>
            </div>
          ) : null}
          <div class="cps-footer">
            <Button variant="secondary" disabled={busy} onClick={cancel}>{ct('cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!dirty || issue != null} onClick={() => { void save(); }}>{ct('save')}</Button>
          </div>
        </div>
      </CpCard>
    );
  }

  // 顯示。
  return (
    <CpCard class="d2-div">
      <div data-cp-rules-text="">
        <div class="cps-head-row">
          <h2 class="cps-h">{ct('rtTitle')}</h2>
          {updatedAt != null ? <span class="cps-note">{ct('rtUpdated', { date: formatUpdatedAt(updatedAt) })}</span> : null}
        </div>
        {viewDoc ? (
          <RichTextView
            doc={viewDoc}
            labels={{ showImage: ct('rtShowImage'), imageAlt: ct('rtImageAlt') }}
            onOpenClub={(id) => route(`/teams/${encodeURIComponent(id)}`)}
          />
        ) : null}
        {files.length ? (
          <RichFileList
            files={files}
            mode="view"
            labels={fileLabels}
            onOpen={(f) => {
              const row = files.find((x) => x.id === f.id);
              if (row) openExternal(rulesFileUrl(cid, row));
            }}
          />
        ) : null}
        {canEdit ? (
          <div class="cps-actions">
            <Button variant="secondary" onClick={startEdit}>{ct('rtEdit')}</Button>
          </div>
        ) : null}
      </div>
    </CpCard>
  );
}
