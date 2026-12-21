interface SystemNoticeProps {
  message: string;
  tone?: 'info' | 'warning';
}

export function SystemNotice({ message, tone = 'info' }: SystemNoticeProps) {
  const styles =
    tone === 'warning'
      ? 'border-amber-500/40 bg-amber-950/50 text-amber-200'
      : 'border-zinc-800 bg-zinc-900/90 text-zinc-200';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full rounded-lg border px-4 py-2.5 text-center text-sm ${styles}`}
    >
      {message}
    </div>
  );
}
