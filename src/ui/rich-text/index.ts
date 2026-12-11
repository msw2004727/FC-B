// 富文字共用元件入口。編輯器只能透過 loadRichTextEditor() 動態載入（顧問 §3.1567 A3：觀眾不載編輯器）。
export { RichTextView, type RichTextViewLabels, type RichTextViewProps } from './RichTextView';
export { RichFileList, formatFileSize, type RichFileListLabels, type RichFileListProps } from './RichFileList';
export {
  checkRichDoc,
  viewRichDoc,
  RICH_LIMITS,
  type RichDoc,
  type RichFile,
  type RichIssue,
} from './model';

export function loadRichTextEditor() {
  return import('./editor/RichTextEditor');
}
