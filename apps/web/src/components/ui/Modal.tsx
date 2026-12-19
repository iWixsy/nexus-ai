import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '../../lib/i18n';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  const { tx } = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#111318] shadow-2xl`}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/[0.08] bg-[#111318]/95 px-6 py-4 backdrop-blur">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-white">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx('Close dialog', 'Pencereyi kapat')}
            className="rounded-lg border border-white/[0.08] bg-[#171a21] p-1.5 text-zinc-400 transition-colors hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: React.ReactNode;
}) {
  const { tx } = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex h-full w-full ${widthClass} flex-col border-l border-white/[0.1] bg-[#111318] shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] bg-[#171a21] px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-white">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx('Close drawer', 'Çekmeceyi kapat')}
            className="rounded-lg border border-white/[0.08] bg-[#1e222b] p-1.5 text-zinc-400 transition-colors hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export function UnsavedChangesModal({
  open,
  reason,
  onConfirmDiscard,
  onCancelStay,
}: {
  open: boolean;
  reason: string;
  onConfirmDiscard: () => void;
  onCancelStay: () => void;
}) {
  const { tx } = useI18n();
  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onCancelStay}
      title={tx('Unsaved Changes', 'Kaydedilmemiş Değişiklikler Var')}
      subtitle={tx(
        'If you leave this settings screen, your pending edits will be discarded.',
        'Bu ayar ekranından ayrılırsanız yaptığınız düzenlemeler kaybolacaktır.',
      )}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <p className="text-sm leading-relaxed text-amber-100">
            {reason ||
              tx(
                'There are unsaved changes in the connector configuration or secret vault key.',
                'Bağlayıcı yapılandırmasında veya sır kasası anahtarında henüz kaydedilmemiş değişiklikler bulunuyor.',
              )}
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancelStay}
            className="rounded-lg border border-white/[0.12] bg-[#1e222b] px-4 py-2 text-sm font-medium text-white transition-colors hover:border-white/[0.24]"
          >
            {tx('Continue Editing', 'Düzenlemeye Devam Et')}
          </button>
          <button
            type="button"
            onClick={onConfirmDiscard}
            className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-4 py-2 text-sm font-semibold text-rose-200 transition-colors hover:bg-rose-500/30"
          >
            {tx('Discard & Leave', 'Değişiklikleri Yoksay ve Çık')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
