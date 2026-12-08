# Versionado y release (mobile + web)

> Léelo antes de publicar una versión, tocar version.json, scripts de versión, tags o workflows de release de Android/iOS.

## 3. Mobile Build & Release

### Workflow Android: `.github/workflows/build-android.yml`

**Triggers:**

- Push a `main` con cambios en `mobile/`
- Tags `mobile@*` (para release a Play Store)
- `workflow_dispatch` manual

**Jobs:**

1. **build-android** (45min timeout):
   - Node 22 + Java 21 + Gradle cache
   - `npm ci` + `npm run build` (Vite) + `npx cap sync android`
   - `./gradlew assembleDebug` (APK para testing)
   - `./gradlew bundleRelease` (AAB para Play Store)
   - Firma con secrets del repo
   - Upload artifacts

2. **deploy-play-store** (solo con tag `mobile@*`):
   - Download AAB firmado
   - Upload a Google Play (internal track)

### Secrets necesarios para Android

| Secret                             | Descripción                         |
| ---------------------------------- | ----------------------------------- |
| `ANDROID_SIGNING_KEY`              | Keystore en base64                  |
| `ANDROID_KEY_ALIAS`                | Alias de la key                     |
| `ANDROID_KEYSTORE_PASSWORD`        | Password del keystore               |
| `ANDROID_KEY_PASSWORD`             | Password de la key                  |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Service account para Play Store API |

### Flujo de Release Mobile

1. Editar `mobile/version.json` → incrementar versión (semver)
2. Ejecutar `node scripts/propagate-version.js` → sincroniza a package.json, build.gradle
3. Escribir las novedades de la versión, para usuarios, en `mobile/whatsnew/whatsnew-es-ES` y `whatsnew-en-US` (máx. 500 caracteres). Es lo que publican Play y App Store tal cual
4. Commit + push a main
5. `ensure-tags.yml` crea tag `mobile@x.y.z` y lanza `release-mobile-app.yml` (producción en Play y revisión en App Store)

---

## 4. Gestión de Versiones

### Source of Truth

Cada proyecto tiene su archivo `version.json`:

```
mobile/version.json    → { "version": "0.1.0" }  (app móvil)
package.json           → "version": "2.0.0"      (web, campo version)
```

### Reglas de Versionado

- **Semantic Versioning**: `MAJOR.MINOR.PATCH`
  - **MAJOR**: Cambios incompatibles (breaking changes)
  - **MINOR**: Nueva funcionalidad compatible
  - **PATCH**: Correcciones de bugs
- **Cada PR debe incrementar la versión** del proyecto afectado
- **Build number** (Android): `major * 10000 + minor * 100 + patch` (ej: 1.2.3 → 10203)

### Scripts de Versión

```bash
# Verificar que la versión fue incrementada respecto a main
node scripts/check-version-bump.js

# Propagar version.json → package.json, build.gradle, etc.
node scripts/propagate-version.js
```

### Auto-Tags: `.github/workflows/ensure-tags.yml`

En cada push a `main`:

- Lee `mobile/version.json` → crea tag `mobile@x.y.z` si no existe
- Lee `package.json` (root) → crea tag `web@x.y.z` si no existe
- Si la versión móvil aún no tiene GitHub Release, lanza `release-mobile-app.yml` sobre el tag (publica en producción)

### Release — Versionado iOS

**Problema:** `propagate-version.js` solo sincronizaba Android (build.gradle). Las versiones iOS en `project.pbxproj` (`MARKETING_VERSION`, `CURRENT_PROJECT_VERSION`) eran manuales y estaban desincronizadas.

**Solución:** `propagate-version.js` ahora propaga también a iOS:

- `MARKETING_VERSION` = version semver (ej: `1.0.0`)
- `CURRENT_PROJECT_VERSION` = build number con misma fórmula que Android (`major×1M + minor×1K + patch`)
- Funciona tanto en modo propagación como en `--check` (CI)

### Release — iOS CI/CD

**Decisión:** Firma manual con p12 + provisioning profile en GitHub Secrets (no Fastlane match).
**Razón:** Más simple, sin dependencias Ruby, mapea al patrón ya usado en Android.

**Workflow** `.github/workflows/build-ios.yml`: 3 jobs (build-ios, deploy-testflight, create-release) — misma estructura que Android.

- `macos-15` runner con Xcode 16.2
- Override de firma en xcodebuild CLI (no se modifica el pbxproj → desarrollo local sigue con Automatic signing)
- Keychain temporal con cleanup
- SPM package cache
- El job `create-release` es idempotente con `softprops/action-gh-release` — complementa el release creado por Android

**Secrets iOS requeridos:** `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID`, `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY_BASE64`

### Release — Flujo Completo

```
mobile/version.json → propagate-version.js → package.json + build.gradle + project.pbxproj
push a main → ensure-tags.yml → tag mobile@x.y.z → release-mobile-app.yml (sobre el tag)
Android → Google Play production (build + subida, o promote si el versionCode ya está en otro track)
iOS → TestFlight (si el build number no está ya subido) → app-store-submit.mjs → revisión de App Store
Cualquier fallo de subida o envío pone el run en rojo con el error de Google/Apple
```
