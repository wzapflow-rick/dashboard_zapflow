'use client';

export function AdminListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/5 p-4 text-sm text-red-300">
      {message} Nenhum resultado foi estimado.{' '}
      <button type="button" onClick={onRetry} className="font-semibold underline">Tentar novamente</button>
    </div>
  );
}
