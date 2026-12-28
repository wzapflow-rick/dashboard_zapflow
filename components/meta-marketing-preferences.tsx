"use client";

import { useEffect, useState } from "react";
import { disableMetaPixel, readMarketingConsent, saveMarketingConsent, trackMetaPageView, type MarketingConsent } from "@/lib/meta-ads";

// Marketing cookies are optional. This control does not block using the site or signing up.
export function MetaMarketingPreferences({ active, route }: { active: boolean; route: string }) {
  const [choice, setChoice] = useState<MarketingConsent | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!active) {
      disableMetaPixel();
      return;
    }
    const saved = readMarketingConsent();
    setChoice(saved);
    if (saved === "granted") trackMetaPageView(route);
  }, [active, route]);
  function choose(value: MarketingConsent) {
    saveMarketingConsent(value);
    setChoice(value);
    setEditing(false);
    if (value === "granted") trackMetaPageView(route);
  }
  if (!active || choice === undefined) return null;
  const panel = choice === null || editing;
  return panel ? (
    <aside aria-label="Preferências de publicidade" className="fixed bottom-4 left-4 right-4 z-[80] mx-auto max-w-sm rounded-xl border border-zinc-700 bg-zinc-950 p-4 text-sm text-zinc-100 shadow-xl sm:left-auto sm:right-4">
      <p className="font-semibold">Cookies de publicidade</p>
      <p className="mt-1 text-xs text-zinc-300">Podemos usar o Pixel da Meta para medir anúncios. É opcional e não interfere no teste ou no cadastro.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => choose("denied")} className="flex-1 rounded-lg border border-zinc-500 px-2 py-2">Recusar</button>
        <button type="button" onClick={() => choose("granted")} className="flex-1 rounded-lg bg-emerald-400 px-2 py-2 font-semibold text-zinc-950">Aceitar</button>
      </div>
    </aside>
  ) : (
    <button type="button" onClick={() => setEditing(true)} className="fixed bottom-1 left-1 z-[65] rounded bg-zinc-950/90 px-2 py-1 text-[10px] text-zinc-300" aria-label="Alterar preferência de publicidade">Cookies de publicidade</button>
  );
}
