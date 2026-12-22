// 俱樂部隊徽與封面的裁切設定：俱樂部頁與建立／編輯表單共用。
// 封面只用在俱樂部頁上方，所以只裁 8:3；取代原本接著再裁一張「俱樂部卡片」（站長 12-22：列表改用隊徽）。
import type { ImageCropperOptions } from '@/features/events/components/event-form/ImageCropper';

export type TeamImageKind = 'avatar' | 'cover';

export function teamImageCropOptions(kind: TeamImageKind): ImageCropperOptions {
  const common: ImageCropperOptions = {
    outputType: 'image/webp',
    quality: 0.9,
    maxZoom: 5,
    cancelText: '取消',
    confirmText: '完成',
  };
  return kind === 'avatar'
    ? {
        ...common,
        aspectRatio: 1,
        outputWidth: 900,
        outputHeight: 900,
        title: '俱樂部隊徽',
        subtitle: '會用在俱樂部頁與俱樂部列表。',
        targetLabel: '俱樂部隊徽',
        recommendedSize: '900 x 900',
        aspectLabel: '1:1',
        previews: [{ label: '俱樂部頁隊徽', layout: 'avatar', aspect: 1, size: 66, radius: 20 }],
      }
    : {
        ...common,
        aspectRatio: 8 / 3,
        outputWidth: 1200,
        outputHeight: 450,
        title: '俱樂部封面',
        subtitle: '會用在俱樂部頁上方。',
        targetLabel: '俱樂部封面',
        recommendedSize: '1200 x 450',
        aspectLabel: '8:3',
        previews: [{ label: '俱樂部頁頂部', layout: 'full', aspect: 1.1, overlay: 'bottom' }],
      };
}
