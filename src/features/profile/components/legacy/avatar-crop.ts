// 個人頁換頭像共用：按需載入裁圖元件、把選到的檔案讀成 data URL。

// 裁圖元件只載入一次（照 B `use-cover-upload.tsx` 的 lazy loader 寫法）。
let cropperModule: Promise<
  typeof import('@/features/events/components/event-form/ImageCropper')
> | null = null;
export function loadImageCropper(): Promise<
  typeof import('@/features/events/components/event-form/ImageCropper')
> {
  cropperModule ??= import('@/features/events/components/event-form/ImageCropper').catch(
    (error: unknown) => {
      cropperModule = null;
      throw error;
    },
  );
  return cropperModule;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string' && result) resolve(result);
      else reject(new Error('Image data URL unavailable'));
    };
    reader.onerror = () => reject(new Error('Image file read failed'));
    reader.onabort = () => reject(new Error('Image file read aborted'));
    try {
      reader.readAsDataURL(file);
    } catch (err) {
      reject(err);
    }
  });
}
