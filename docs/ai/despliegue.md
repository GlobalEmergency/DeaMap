# Despliegue

> Léelo antes de cambiar vercel.json, el build de Vercel, crons o el despliegue de mobile.

## 12. Despliegue

### Web → Vercel (automático)

- Vercel detecta push a `main` y despliega automáticamente
- Build: `node scripts/migrate.js && next build`
- PRs obtienen preview deployments con URL única
- Branches feature obtienen base de datos aislada
- Cron: `/api/cron/process-waiting-jobs` cada minuto
- Config: `vercel.json` (timeouts, headers de seguridad, rewrites)

### Mobile → Google Play Store (via GitHub Actions)

- Crear tag `mobile@x.y.z` → dispara build + deploy automático
- Track: `internal` por defecto (testing), promover manualmente a producción
- Requiere secrets configurados en el repo (ver sección 3)
