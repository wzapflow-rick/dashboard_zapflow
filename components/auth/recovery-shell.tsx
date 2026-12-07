import Link from 'next/link';
import type { ReactNode } from 'react';

export function RecoveryShell({ title, children }: { title: string; children: ReactNode }) {
    return (
        <main className="grid min-h-screen place-items-center bg-[#080706] px-4 py-10 text-[#f4efe7]">
            <section className="w-full max-w-md space-y-5 rounded-2xl border border-amber-500/20 bg-stone-900 px-6 py-8 sm:px-9">
                <p className="text-sm font-bold text-amber-400">ZapFlash</p>
                <h1 className="text-2xl font-bold">{title}</h1>
                {children}
                <Link href="/login" className="inline-block text-sm font-medium text-amber-300 underline">Voltar para o login</Link>
            </section>
        </main>
    );
}
