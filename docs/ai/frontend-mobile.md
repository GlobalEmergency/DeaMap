# Frontend web, app móvil y decisiones de mobile

> Léelo antes de tocar la app web (Next.js) o la app móvil (Ionic/Capacitor), su HTTP, auth o compatibilidad WebView.

## 11. Frontend

### Web (Next.js 15 + React 19)

- **Server Components** por defecto. Solo usar `'use client'` cuando sea necesario
- **App Router**: Todas las rutas en `src/app/`
- **Optimización de imágenes**: Usar `next/image`
- **Suspense boundaries** para mejor UX en cargas
- **Mobile-first** con Tailwind CSS

```typescript
// Breakpoints Tailwind
sm: "640px"; // Mobile landscape
md: "768px"; // Tablet
lg: "1024px"; // Desktop
xl: "1280px"; // Large desktop
```

### Mobile (Ionic React + Capacitor)

- **Clean Architecture**: domain → application → infrastructure → presentation
- **Leaflet** para mapas (mismo que web, funciona en WebView). **NO** MapKit/Google Maps nativos. No se necesita `com.apple.developer.maps` en iOS
- **Capacitor Preferences** para token storage (SharedPreferences/UserDefaults)
- **Bearer token auth** (no cookies, Capacitor WebView no las comparte)
- **HTTP en nativo**: `CapacitorHttp.request()` llamado DIRECTAMENTE (no fetch-patching). `CapacitorHttp: { enabled: false }` en capacitor.config.ts. En web/dev se usa `fetch` estándar vía Vite proxy
- **Legacy support**: `@vitejs/plugin-legacy` con targets `Chrome >= 61, Android >= 5` + polyfill `globalThis` en index.html para WebViews antiguos

**Scripts de desarrollo:**

```bash
cd mobile
npm run dev               # Servidor Vite local
npm run android:live      # Live reload en dispositivo Android
npm run ios:live          # Live reload en dispositivo iOS
npm run android           # Build + deploy a dispositivo (producción)
npm run android:open      # Abrir Android Studio
npm run ios:open          # Abrir Xcode
```

## 14. Decisiones Arquitectónicas (Historial)

### Mobile — HTTP y WebView

**Problema:** El `hostname: "deamap.es"` en capacitor.config.ts (necesario para autofill de credenciales) hace que el WebView intercepte TODAS las peticiones a `https://deamap.es/*` como assets locales. `CapacitorHttp: { enabled: true }` NO intercepta peticiones al mismo hostname — las trata como "locales". Resultado: las API calls devuelven `index.html` (SPA fallback) en vez de JSON.

**Solución:** `HttpClient` usa `CapacitorHttp.request()` directamente en nativo (bypass total del WebView). En web/dev, `fetch` estándar vía Vite proxy. `CapacitorHttp: { enabled: false }`.

### Mobile — DDD Ports

**Ports creados:** `IHttpClient`, `IGeolocationService`, `IReverseGeocodeService`, `IAuthRepository`, `IAedRepository`.
**Regla:** Infraestructura nunca se importa desde presentation. Todo se resuelve en `mobile/src/infrastructure/di/container.ts`.

### Mobile — React Performance

- `React.memo` en markers de mapa (DeaMarker, ClusterMarker)
- `useMemo` para refs estables (center, event handlers)
- `useRef` para valores usados en effects (evita eslint-disable de exhaustive-deps)
- `requestIdRef` pattern para evitar stale data en hooks async (useAedDetail)

### Mobile — Value Objects

- `Password`: Valida reglas de contraseña. Método estático `Password.validate(password): string[]`
- Los VO se ubican en `mobile/src/domain/models/`

### Mobile — Compatibilidad

- **`globalThis` polyfill**: Inline en `index.html` antes del bundle. Necesario para WebViews Android pre-Chrome 71.
- **`@vitejs/plugin-legacy`**: Targets `Chrome >= 61, Android >= 5` para máxima compatibilidad.

### Mobile — Auth/UX Flow

**Problema:** El perfil redirigía a páginas standalone (`/login`, `/register`) lo que causaba una navegación fragmentada y poco fluida. El usuario perdía el tab bar al navegar. Se usaban iconos de Ionicons (`heartCircle`, `heartOutline`) como "logo" de la app, dando aspecto de branding ajeno.

**Solución:**

- **Formulario inline en ProfileTabPage**: Login y registro embebidos directamente en el tab Perfil con un toggle "¿No tienes cuenta? / ¿Ya tienes cuenta?". El usuario nunca sale de la navegación con tabs.
- **Branding propio**: Se usa `/icon-96x96.png` (icono de la app) en lugar de Ionicons genéricos como logotipo.
- **LoginPage / RegisterPage simplificadas**: Se mantienen como fallback para AuthGuard redirects y deep links, pero el flujo principal es el inline en el tab Perfil.
- **Sin navegación a páginas externas**: Tras login/register exitoso, el AuthContext se actualiza y el ProfileTabPage muestra automáticamente el perfil del usuario (no `history.push`).
