import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { RadioGroup } from '@/ui/RadioGroup';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import type { ReportReason } from '@/data/contract/callables';
import { useModerationT } from '../moderation-i18n';
import {
  canSubmitReport,
  reasonsFor,
  ReportError,
  reportErrorKey,
  sendReport,
  type ReportTarget,
} from '../data/report-api';
import '../moderation.css';

function titleKeyFor(targetType: ReportTarget['targetType']): string {
  switch (targetType) {
    case 'user':
    case 'pmPeer':
      return 'title.user';
    case 'comment':
    case 'reply':
      return 'title.comment';
    case 'event':
      return 'title.event';
    case 'team':
      return 'title.team';
  }
}

export function ReportSheet(props: { target: ReportTarget; onClose: () => void }): JSX.Element | null {
  const { target, onClose } = props;
  const t = useModerationT(true);
  const alive = useRef(true);
  const [reason, setReason] = useState<string>(() => reasonsFor(target.targetType)[0] ?? '');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  if (!t) return null;

  const options = reasonsFor(target.targetType).map((code) => ({
    value: code,
    label: t(`reason.${code}`),
  }));

  const canSubmit = canSubmitReport(reason as ReportReason, detail) && !busy;

  const submit = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendReport(target, reason as ReportReason, detail);
      if (!alive.current) return;
      if (result === 'ok') {
        onClose();
        toast.show({ message: t('received'), tone: 'success' });
      }
      // 'demo' → 不關表單
    } catch (err) {
      if (!alive.current) return;
      const code = err instanceof ReportError ? err.code : 'INTERNAL';
      toast.show({ message: t(reportErrorKey(code)), tone: 'error' });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <BottomSheet
      open
      title={t(titleKeyFor(target.targetType))}
      onClose={onClose}
      footer={
        <div class="mod-sheet-foot">
          <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            onClick={() => {
              submit().catch(() => undefined);
            }}
            disabled={!canSubmit}
            loading={busy}
          >
            {t('submit')}
          </Button>
        </div>
      }
    >
      <div class="mod-sheet-body">
        <RadioGroup
          label={t('reasonLabel')}
          value={reason}
          onValueChange={setReason}
          options={options}
        />
        <Textarea
          label={t('detailLabel')}
          required={reason === 'other'}
          value={detail}
          maxLength={300}
          placeholder={t('detailPh')}
          onValueChange={setDetail}
          class="mod-detail"
        />
      </div>
    </BottomSheet>
  );
}
