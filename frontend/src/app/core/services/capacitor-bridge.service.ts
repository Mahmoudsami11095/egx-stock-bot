import { Injectable } from '@angular/core';

export const NATIVE_API_BASE_URL = 'https://egx-stock-bot.vercel.app';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    StatusBar?: {
      setStyle?: (options: { style: 'DARK' | 'LIGHT' | 'DEFAULT' }) => Promise<void>;
      setBackgroundColor?: (options: { color: string }) => Promise<void>;
      setOverlaysWebView?: (options: { overlay: boolean }) => Promise<void>;
    };
    App?: {
      addListener?: (
        eventName: 'backButton',
        listenerFunc: (event: { canGoBack: boolean }) => void
      ) => Promise<{ remove: () => Promise<void> }>;
      exitApp?: () => Promise<void>;
    };
    SplashScreen?: {
      hide?: (options?: { fadeOutDuration?: number }) => Promise<void>;
    };
  };
}

function getCapacitor(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeCapacitorPlatform(): boolean {
  try {
    return Boolean(getCapacitor()?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function getCapacitorApiBaseUrl(): string {
  return isNativeCapacitorPlatform() ? NATIVE_API_BASE_URL : '';
}

@Injectable({
  providedIn: 'root',
})
export class CapacitorBridgeService {
  private initialized = false;

  isNativePlatform(): boolean {
    return isNativeCapacitorPlatform();
  }

  getApiBaseUrl(): string {
    return getCapacitorApiBaseUrl();
  }

  initNativeApp(): void {
    if (this.initialized || !this.isNativePlatform()) {
      return;
    }
    this.initialized = true;

    const plugins = getCapacitor()?.Plugins;
    if (!plugins) {
      return;
    }

    try {
      void plugins.StatusBar?.setOverlaysWebView?.({ overlay: false }).catch(() => {});
      void plugins.StatusBar?.setBackgroundColor?.({ color: '#0b0f19' }).catch(() => {});
      void plugins.StatusBar?.setStyle?.({ style: 'DARK' }).catch(() => {});
    } catch {
      // Ignore unavailable StatusBar plugin errors
    }

    try {
      void plugins.App?.addListener?.('backButton', ({ canGoBack }) => {
        if (canGoBack && window.history.length > 1) {
          window.history.back();
        } else {
          void plugins.App?.exitApp?.().catch(() => {});
        }
      })?.catch(() => {});
    } catch {
      // Ignore unavailable App plugin errors
    }

    try {
      setTimeout(() => {
        void plugins.SplashScreen?.hide?.({ fadeOutDuration: 250 }).catch(() => {});
      }, 150);
    } catch {
      // Ignore unavailable SplashScreen plugin errors
    }
  }
}
