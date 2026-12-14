import { useEffect } from 'react';

export default function Modal({
  open,
  isOpen,
  onClose,
  title,
  children,
  size = 'md',
  centered = false,
  closeOnBackdrop = false,
}) {
  const modalOpen = Boolean(open ?? isOpen);

  useEffect(() => {
    if (!modalOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modalOpen, onClose]);

  if (!modalOpen) return null;

  const sizes = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    '2xl': 'max-w-5xl',
    full: 'max-w-6xl',
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-center overflow-y-auto bg-slate-950/70 p-4 sm:p-8 backdrop-blur-xs animate-in fade-in duration-150 ${
        centered ? 'items-center pt-16 sm:pt-20' : 'items-start'
      }`}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className={`w-full ${sizes[size] || sizes.md} my-6 rounded-3xl border border-slate-200 bg-white p-0 shadow-2xl dark:border-slate-800 dark:bg-[#111827] dark:text-slate-100 overflow-hidden transform transition-all`} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white transition"
            aria-label="Close modal"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}
