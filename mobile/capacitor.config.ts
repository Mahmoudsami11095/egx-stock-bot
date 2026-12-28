import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.egxstocks.app',
  appName: 'EGX Stocks',
  webDir: '../frontend/dist/frontend/browser',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0b0f19',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#0b0f19',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0b0f19',
      overlaysWebView: false,
    },
  },
};

export default config;
