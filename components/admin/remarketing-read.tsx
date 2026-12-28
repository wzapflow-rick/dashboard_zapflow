'use client';

import { useRef, useState } from 'react';

/** Ignore responses superseded by a new search, filter or reload. */
export function useRemarketingRead() {
  const request = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  function invalidate() {
    request.current++;
    setLoading(true);
    setLoadError(false);
  }

  async function run<T>(read: () => Promise<T>, apply: (data: T) => void) {
    const id = ++request.current;
    setLoading(true);
    setLoadError(false);
    try {
      const data = await read();
      if (request.current === id) apply(data);
    } catch {
      if (request.current === id) setLoadError(true);
    } finally {
      if (request.current === id) setLoading(false);
    }
  }

  return { loading, loadError, run, invalidate };
}

export function requireRead<T extends { success: boolean }>(result: T): T {
  if (!result.success) throw new Error('Falha ao carregar dados');
  return result;
}

export function RemarketingLoadError({ title, retry }: { title: string; retry: () => void }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">{title}</h1>
      <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-red-400">
        Não foi possível carregar os dados. Nenhum total ou registro será exibido até uma nova leitura.
        <button type="button" onClick={retry} className="block mt-3 font-medium text-orange-400 hover:text-orange-300">
          Tentar novamente
        </button>
      </div>
    </div>
  );
}
