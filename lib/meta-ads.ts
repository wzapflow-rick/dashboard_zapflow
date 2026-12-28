// The same, non-secret dataset must be used by both public acquisition surfaces.
export const META_PIXEL_ID = "849535351307419";
export const META_CONSENT_COOKIE = "zf_meta_marketing";
export type MarketingConsent = "granted" | "denied";
type PixelCall = (...args: unknown[]) => void;
type PixelQueue = PixelCall & { callMethod?: PixelCall; queue: unknown[][]; push: PixelCall; loaded: boolean; version: string };

let initialized = false;
let enabled = false;
let lastPage = "";
const sentEvents = new Set<string>();
const allowedHosts = new Set(["wzapflow.com.br", "www.wzapflow.com.br", "cardapio.wzapflow.com.br", "usezapflash.com.br", "www.usezapflash.com.br", "cardapio.usezapflash.com.br"]);

function isProductionHost() {
  return typeof window !== "undefined" && (process.env.NODE_ENV === "test" || allowedHosts.has(window.location.hostname));
}
function pixel(): PixelCall | undefined {
  return (window as unknown as { fbq?: PixelCall }).fbq;
}
export function readMarketingConsent(): MarketingConsent | null {
  if (typeof document === "undefined") return null;
  try {
    const value = document.cookie.split("; ").find((part) => part.startsWith(META_CONSENT_COOKIE + "="))?.split("=")[1];
    return value === "granted" || value === "denied" ? value : null;
  } catch { return null; }
}
function cookieDomain() {
  const host = window.location.hostname;
  const root = ["wzapflow.com.br", "usezapflash.com.br"].find((domain) => host === domain || host.endsWith("." + domain));
  return root ? "; Domain=." + root : "";
}
export function saveMarketingConsent(choice: MarketingConsent) {
  if (!isProductionHost()) return;
  try {
    document.cookie = META_CONSENT_COOKIE + "=" + choice + "; Path=/; Max-Age=15552000; SameSite=Lax" + cookieDomain() + (window.location.protocol === "https:" ? "; Secure" : "");
  if (choice === "denied") {
    disableMetaPixel();
    // Remove only first-party advertising identifiers; never touch session cookies.
    for (const name of ["_fbp", "_fbc"]) {
      document.cookie = name + "=; Max-Age=0; Path=/";
      document.cookie = name + "=; Max-Age=0; Path=/" + cookieDomain();
    }
  }
  } catch { if (choice === "denied") disableMetaPixel(); }
}
function installQueue() {
  if (pixel()) return;
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, args);
    else fbq.queue.push(args);
  } as PixelQueue;
  fbq.queue = [];
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  const w = window as unknown as { fbq: PixelCall; _fbq?: PixelCall };
  w.fbq = fbq;
  w._fbq ||= fbq;
  const script = document.createElement("script");
  script.id = "zapflash-meta-pixel";
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
}
export function enableMetaPixel(): boolean {
  if (!isProductionHost() || !["/", "/signup", "/landing"].includes(window.location.pathname) || readMarketingConsent() !== "granted") return false;
  try {
    installQueue();
    const fbq = pixel();
    if (!fbq) return false;
    if (!initialized) {
      // Never infer events from user form fields or enable advanced matching.
      fbq("set", "autoConfig", false, META_PIXEL_ID);
      fbq("consent", "grant");
      fbq("init", META_PIXEL_ID);
      initialized = true;
      enabled = true;
    } else if (!enabled) {
      fbq("consent", "grant");
      enabled = true;
    }
    return true;
  } catch {
    // Analytics must never prevent registration or payment.
    return false;
  }
}
export function disableMetaPixel() {
  if (!enabled || typeof window === "undefined") return;
  try { pixel()?.("consent", "revoke"); } catch { /* optional telemetry */ }
  enabled = false;
  lastPage = "";
}
export function trackMetaPageView(path: string) {
  if (!enableMetaPixel() || lastPage === path) return;
  try {
    pixel()?.("trackSingle", META_PIXEL_ID, "PageView");
    lastPage = path;
  } catch { /* optional telemetry */ }
}
export function trackMetaEvent(eventName: "CompleteRegistration" | "StartTrial" | "ViewContent" | "Contact", dedupeKey?: string) {
  if (!enableMetaPixel()) return;
  const key = dedupeKey ? eventName + ":" + dedupeKey : "";
  try {
    if (key && (sentEvents.has(key) || sessionStorage.getItem("zf_meta_sent:" + key))) return;
  } catch { if (key && sentEvents.has(key)) return; }
  try {
    pixel()?.("trackSingle", META_PIXEL_ID, eventName, {});
    if (key) {
      sentEvents.add(key);
      try { sessionStorage.setItem("zf_meta_sent:" + key, "1"); } catch { /* in-memory dedupe remains */ }
    }
  } catch { /* optional telemetry */ }
}
export function trackMetaCustom(event: "DemoStarted" | "DemoCompleted" | "SignupRedirect") {
  if (!enableMetaPixel()) return;
  try { pixel()?.("trackSingleCustom", META_PIXEL_ID, event, {}); } catch { /* optional telemetry */ }
}
