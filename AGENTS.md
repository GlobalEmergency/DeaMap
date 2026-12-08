# AGENTS.md — Guía de Desarrollo para Agentes IA

Este documento establece las directrices **obligatorias** que deben seguir todos los agentes de IA (Claude Code, Copilot, etc.) al trabajar en el proyecto DeaMap. Es la fuente de verdad para convenciones, arquitectura, CI/CD y flujos de trabajo.

DeaMap is an AED (Automated External Defibrillator) management platform built with Next.js 15, Prisma ORM, and PostgreSQL with PostGIS. It uses Domain-Driven Design (DDD) architecture for the import module.

## Stack y estructura

- Web: Next.js 15 (App Router) + React 19, Prisma + PostgreSQL/PostGIS, JWT (`jose`) + bcrypt, Leaflet, Tailwind; tests Vitest + Playwright (e2e).
- Mobile (`mobile/`): Ionic React + Capacitor, Vite.
- `src/` (`app/`, `components/`, `lib/`, `import/` DDD, `batch/`, `types/`), `mobile/`, `prisma/`, `scripts/`, `tests/`, `docs/`, `.github/workflows/`.

## Comandos

```bash
npm run dev              # Start development server
npm run build            # Production build
npm run type-check       # TypeScript check
npm run lint             # ESLint
npm run format:check     # Prettier check
npm run test:unit        # Unit tests (Vitest)
npm run test:integration # Integration tests (Vitest)
npm run test:e2e         # E2E tests (Playwright)
npm run validate         # format:check + lint + type-check (solo web)
npm run db:migrate:dev   # nueva migración (dev); db:migrate aplica en producción
```

Mobile: `cd mobile && npm run lint && npm run type-check && npm run build`.

## Reglas duras

- Pre-commit/fin de tarea: `npm run lint:fix` y `npm run build` deben pasar (mobile: lint, type-check, build). Sin eso no se commitea. → `docs/ai/reglas-agentes.md`
- NUNCA modificar una migración Prisma existente (checksums, rompe producción); NUNCA `DROP`/`TRUNCATE`/`DELETE FROM`/`ALTER COLUMN ... TYPE` sin aprobación explícita; usar guards `IF [NOT] EXISTS` y `DEFAULT` sensible. → `docs/ai/base-de-datos.md`
- `requireAuth()`/`requireAdmin()` lanzan `AuthError`: nunca añadir `if (!user)` tras ellos. → `docs/ai/backend-api.md`
- Multi-write DB = `prisma.$transaction()`; I/O de red (S3, descargas) fuera de la transacción. → `docs/ai/backend-api.md`
- Audit trail solo con helpers de `src/lib/audit.ts`; cambios de estado AED con `validateStatusTransition()` (`src/lib/aed-status.ts`). → `docs/ai/backend-api.md`
- PATCH admin DEA: usar `ALLOWED_AED_FIELDS` (no duplicar listas); rate limit con `createRateLimiter()`, errores con `apiError()`; image proxy requiere auth. → `docs/ai/backend-api.md`
- Cada PR incrementa la versión del proyecto afectado (semver); novedades en `mobile/whatsnew/`. → `docs/ai/versionado-release.md`
- Mobile: HTTP nativo con `CapacitorHttp.request()` directo (`CapacitorHttp: { enabled: false }`), Bearer token, Leaflet (no mapas nativos), infraestructura nunca importada desde presentation. → `docs/ai/frontend-mobile.md`
- Tests con Vitest (no Jest), mocks de dependencias externas, naming `should[ExpectedBehavior]When[Condition]`. → `docs/ai/testing.md`
- TypeScript strict, sin `any`, Conventional Commits, GitHub Actions de terceros pinneadas a SHA. → `docs/ai/convenciones.md`
- Dejar código comentado o TODOs sin ticket está prohibido; preferir editar archivos existentes. → `docs/ai/reglas-agentes.md`

## Documentación detallada

- `docs/ai/reglas-agentes.md` — léelo antes de dar una tarea por terminada o de hacer commit (checklist, SIEMPRE/NUNCA, prioridades).
- `docs/ai/base-de-datos.md` — léelo antes de tocar migraciones, esquema Prisma o la base de datos de rama.
- `docs/ai/backend-api.md` — léelo antes de escribir rutas API, auth, permisos de organización, audit trail o transacciones.
- `docs/ai/arquitectura-ddd.md` — léelo antes de crear capas, entidades, use cases o repositorios (SOLID, Clean Code, DDD, Outside-In).
- `docs/ai/testing.md` — léelo antes de escribir o modificar tests.
- `docs/ai/convenciones.md` — léelo antes de commits, ramas, TypeScript o configurar ESLint/Prettier.
- `docs/ai/estructura-proyecto.md` — léelo antes de añadir carpetas o si no sabes dónde va un fichero.
- `docs/ai/frontend-mobile.md` — léelo antes de tocar la web o la app móvil (Capacitor, WebView, decisiones arquitectónicas, historial).
- `docs/ai/ci-cd.md` — léelo antes de tocar workflows de GitHub Actions o diagnosticar CI.
- `docs/ai/versionado-release.md` — léelo antes de publicar versión, tags o release de Android/iOS.
- `docs/ai/despliegue.md` — léelo antes de cambiar vercel.json, build/crons de Vercel o despliegue mobile.
