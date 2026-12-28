# EGX Stocks — Android APK & AAB Automation

This workspace packages the Angular 22 web app (`../frontend`) into a native Android app using **Capacitor** without adding any Android dependencies to `frontend/package.json` (keeping Azure VM and Vercel deployments fast and isolated).

## App Identity
- **App Name:** `EGX Stocks`
- **Package ID:** `com.egxstocks.app`
- **Web Bundle Source:** `../frontend/dist/frontend/browser`
- **Native API Base URL:** `https://egx-stock-bot.vercel.app` (injected automatically at runtime by `apiBaseUrlInterceptor` only inside the native Android app)

## Automated CI/CD (GitHub Actions)
Workflow: [`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml)

### Triggers
- Every push to `main` touching `frontend/**`, `mobile/**`, or `.github/workflows/android-apk.yml` → updates the rolling **`android-latest`** prerelease with signed `egx-stocks-latest.apk`, `egx-stocks-v<version>.apk`, `egx-stocks-v<version>.aab`, and `SHA256SUMS.txt`.
- Pushing a version tag like `v1.0.0` → publishes a formal GitHub Release under that tag with auto-generated release notes, signed APK, Play Store AAB, and SHA-256 checksums.
- Manual run via **Actions → Build & Release Android APK → Run workflow** (with optional `release_tag` and `build_aab`).

### Direct Download Link (Latest Signed APK)
`https://github.com/Mahmoudsami11095/egx-stock-bot/releases/download/android-latest/egx-stocks-latest.apk`

### Required GitHub Secrets (Signing)
Configured via `gh secret set` (never commit keystores or passwords):
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Every CI release build verifies the final APK signature with `apksigner verify --verbose --print-certs`.

## Cutting a Versioned Release
```bash
# 1. Bump version in mobile/package.json (e.g. 1.1.0), commit & push
git tag v1.1.0
git push origin v1.1.0
```

## Local Sync & Asset Regeneration
```bash
# Regenerate adaptive icons & dark splash screens from frontend/src/favicon.svg
npm --prefix mobile run assets

# Rebuild Angular web app and sync into mobile/android
npm run mobile:sync
```

> **Note:** Local Gradle builds require JDK 21 and the Android SDK (`ANDROID_HOME`). Alternatively, trigger the GitHub Actions workflow to build in the cloud with zero local SDK setup.
