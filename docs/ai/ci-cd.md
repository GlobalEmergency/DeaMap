# CI/CD Pipeline

> Léelo antes de tocar workflows de GitHub Actions o diagnosticar un fallo de CI.

## 2. CI/CD Pipeline

### Estructura de Jobs

```
PR / Push a main|develop
    ↓
┌────────────────────────────────────────┐
│ migration-safety (solo PRs, 10min)     │
│ Detecta DROP TABLE, TRUNCATE, etc.     │
└────────────────────────────────────────┘
    ↓ (en paralelo)
┌──────────────┐ ┌────────────┐ ┌────────────────┐
│ quality      │ │ test       │ │ mobile-build   │
│ (15min)      │ │ (15min)    │ │ (15min)        │
│ type-check   │ │ unit tests │ │ type-check     │
│ lint         │ │ integration│ │ lint           │
│ format:check │ │            │ │ build (Vite)   │
└──────────────┘ └────────────┘ └────────────────┘
    ↓ (todos éxito)
┌────────────────────────────────────────┐
│ build (20min)                           │
│ Next.js production build                │
└────────────────────────────────────────┘
```

### Archivo: `.github/workflows/ci.yml`

- **Concurrency**: `cancel-in-progress: true` — cancela runs anteriores del mismo branch
- **Timeouts**: Cada job tiene `timeout-minutes` para evitar minutos desperdiciados
- **Caching**: npm cache por defecto en `actions/setup-node`

### Optimización de Costes

| Estrategia                    | Implementación                               | Ahorro                    |
| ----------------------------- | -------------------------------------------- | ------------------------- |
| Timeouts en todos los jobs    | `timeout-minutes: 10-20`                     | Evita jobs colgados       |
| Cancel in-progress            | `cancel-in-progress: true`                   | No duplica runs           |
| lint-staged en pre-commit     | Solo archivos staged                         | Menos errores llegan a CI |
| Android build condicional     | Solo en push a main con cambios mobile/      | No build en cada PR       |
| Vercel nativo                 | Next.js se despliega via Vercel, no desde CI | No duplica build          |
| Artifacts con retención corta | Debug APK 14d, Release 30d                   | Menos storage             |

### CI/CD

- **GitHub Actions**: third-party actions pinneadas a commit SHA (no tags)
- **Prettier**: gate duro en CI (sin `continue-on-error`)
- **Version sync**: `scripts/propagate-version.js --check` en job quality
- **moduleResolution**: `"Bundler"` en tsconfigs mobile (ESM + Vite)
