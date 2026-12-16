import { useToastStore } from '../store/toast';

const KIND_STYLE: Record<string, string> = {
  info: 'border-[rgba(212,168,83,0.45)] bg-[rgba(12,28,22,0.95)] text-[var(--text-0)]',
  success: 'border-[rgba(95,191,143,0.55)] bg-[rgba(11,38,28,0.96)] text-[#b9efd3]',
  error: 'border-[rgba(224,108,95,0.6)] bg-[rgba(46,20,17,0.96)] text-[#f6c0b8]',
};

const KIND_ICON: Record<string, string> = {
  info: 'ℹ',
  success: '✓',
  error: '✕',
};

export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="alert"
          onClick={() => dismiss(t.id)}
          className={`pointer-events-auto flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-4 py-2.5 text-sm shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur fade-in ${
            KIND_STYLE[t.kind] ?? KIND_STYLE.info
          }`}
        >
          <span className="mt-0.5 shrink-0 text-xs font-bold opacity-90">{KIND_ICON[t.kind] ?? 'ℹ'}</span>
          <span className="leading-5 break-words">{t.message}</span>
        </div>
      ))}
    </div>
  );
}
