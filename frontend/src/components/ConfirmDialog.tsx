import { useCallback, useId, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { CloseIcon } from './Icons';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
  isSubmitting?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmDialogHeader({
  titleId,
  title,
  isSubmitting,
  onCancel,
}: Readonly<{
  titleId: string;
  title: string;
  isSubmitting: boolean;
  onCancel: () => void;
}>) {
  return (
    <div className="dialog-header">
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      <button
        type="button"
        className="dialog-close-btn"
        aria-label="Close dialog"
        disabled={isSubmitting}
        onClick={onCancel}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

function ConfirmDialogFooter({
  cancelBtnRef,
  cancelLabel,
  confirmLabel,
  variant,
  isSubmitting,
  onConfirm,
  onCancel,
}: Readonly<{
  cancelBtnRef: React.RefObject<HTMLButtonElement | null>;
  cancelLabel: string;
  confirmLabel: string;
  variant: 'primary' | 'danger';
  isSubmitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>) {
  return (
    <div className="dialog-footer">
      <button
        ref={cancelBtnRef}
        type="button"
        className="btn btn-secondary"
        disabled={isSubmitting}
        onClick={onCancel}
      >
        {cancelLabel}
      </button>
      <button
        type="button"
        className={`btn ${variant === 'danger' ? 'btn-danger' : 'btn-primary'}`}
        disabled={isSubmitting}
        onClick={onConfirm}
      >
        {isSubmitting ? 'Processing...' : confirmLabel}
      </button>
    </div>
  );
}

function useConfirmDialogFocus(
  isSubmitting: boolean,
  onCancel: () => void
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const handleEscape = useCallback(() => {
    if (!isSubmitting) onCancel();
  }, [isSubmitting, onCancel]);

  useFocusTrap({
    active: true,
    containerRef: panelRef,
    initialFocusRef: cancelBtnRef,
    onEscape: handleEscape,
    canEscape: !isSubmitting,
  });

  return { panelRef, cancelBtnRef };
}

function ConfirmDialogSurface(props: Readonly<Omit<ConfirmDialogProps, 'isOpen'>>) {
  const { title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel' } = props;
  const { variant = 'primary', isSubmitting = false, onConfirm, onCancel } = props;
  const titleId = useId();
  const descriptionId = useId();
  const { panelRef, cancelBtnRef } = useConfirmDialogFocus(isSubmitting, onCancel);

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onCancel();
      }}
    >
      <div
        ref={panelRef}
        className="dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <ConfirmDialogHeader
          titleId={titleId}
          title={title}
          isSubmitting={isSubmitting}
          onCancel={onCancel}
        />
        <p id={descriptionId} className="dialog-description">
          {description}
        </p>
        <ConfirmDialogFooter
          cancelBtnRef={cancelBtnRef}
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          variant={variant}
          isSubmitting={isSubmitting}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </div>
    </div>
  );
}

export function ConfirmDialog({
  isOpen,
  ...surfaceProps
}: Readonly<ConfirmDialogProps>) {
  if (!isOpen) return null;
  return <ConfirmDialogSurface {...surfaceProps} />;
}
