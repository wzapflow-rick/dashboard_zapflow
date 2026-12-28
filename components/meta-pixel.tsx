"use client";

import { usePathname } from "next/navigation";
import { MetaMarketingPreferences } from "@/components/meta-marketing-preferences";
import { trackMetaEvent } from "@/lib/meta-ads";

export function MetaPixel() {
  const pathname = usePathname();
  // Never initialize advertising telemetry in the authenticated dashboard,
  // customer menus, checkout/payment, or token-bearing activation URLs.
  return <MetaMarketingPreferences active={pathname === "/signup" || pathname === "/landing"} route={pathname ?? ""} />;
}

export const MetaEvents = {
  completedTrial: (key: string) => {
    if (window.location.pathname !== "/signup") return;
    trackMetaEvent("CompleteRegistration", key);
    trackMetaEvent("StartTrial", key);
  },
  completeRegistration: (key: string) => {
    if (window.location.pathname !== "/signup") return;
    trackMetaEvent("CompleteRegistration", key);
  },
};
