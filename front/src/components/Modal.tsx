import type { ReactNode } from 'react';

export function Modal({
  title,
  onClose,
  children,
  footer,
  widthClass = 'max-w-lg',
}: {
  title?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className={`panel flex max-h-[90vh] w-full flex-col ${widthClass}`}>
        {(title || onClose) && (
          <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
            <h3 className="text-base font-semibold text-[var(--text-0)]">{title}</h3>
            {onClose && (
              <button
                type="button"
                className="btn btn-ghost btn-sm !min-h-[32px] !px-2"
                onClick={onClose}
                aria-label="关闭"
              >
                ✕
              </button>
            )}
          </div>
        )}
        <div className="scroll-thin flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
