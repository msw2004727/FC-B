// Storage 只在這裡動態載入，不進首屏（上傳補充規則 PDF 才載）。
// 依序試 storage 上傳目標（主 bucket → 預設 bucket）；某一個失敗就換下一個，全部失敗丟最後一個錯誤。
// 檔名 20 碼英數（A–Z a–z 0–9，用 crypto.getRandomValues 產生），contentType 固定 application/pdf。

export const RULES_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const RULES_FILES_MAX = 5;

const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function tmpName(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 20; i += 1) {
    out += NAME_CHARS.charAt(bytes[i]! % NAME_CHARS.length);
  }
  return out;
}

/** 補充規則 PDF 的公開網址（bucket 可能帶「gs://」前綴，這裡兩種寫法都接受）。 */
export function rulesFileUrl(cid: string, file: { id: string; bucket: string }): string {
  const bucket = file.bucket.replace(/^gs:\/\//, '');
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(`files/competitions/${cid}/${file.id}.pdf`)}?alt=media`;
}

export async function uploadRulesPdf(
  uid: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<{ bucket: string; tmpPath: string }> {
  const [{ ref, uploadBytesResumable }, { getStorageUploadTargets }] = await Promise.all([
    import('firebase/storage'),
    import('@/data/storage'),
  ]);
  const targets = await getStorageUploadTargets();
  const name = tmpName();
  const path = `uploads/pdf/${uid}/${name}.pdf`;
  let lastError: unknown = null;
  for (const target of targets) {
    try {
      const task = uploadBytesResumable(ref(target.service, path), file, { contentType: 'application/pdf' });
      await new Promise<void>((resolve, reject) => {
        task.on(
          'state_changed',
          (snapshot) => {
            const total = snapshot.totalBytes;
            if (total > 0) onProgress(Math.round((snapshot.bytesTransferred / total) * 100));
          },
          (err) => reject(err),
          () => resolve(),
        );
      });
      return { bucket: target.bucket.replace(/^gs:\/\//, ''), tmpPath: path };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('no upload target');
}
