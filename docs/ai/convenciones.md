# Convenciones (commits, branches, TypeScript, lint)

> Léelo antes de hacer commit, crear una rama o configurar lint/formato.

## 9. Convenciones

### Commits (Conventional Commits)

```
type(scope): descripción corta

Tipos: feat, fix, refactor, test, docs, chore, ci, perf
Scopes: mobile, api, auth, import, batch, db, ci, deps

Ejemplos:
  feat(mobile): add offline map caching
  fix(api): correct CORS headers for Capacitor origins
  chore(deps): bump next from 15.0.0 to 15.1.0
  ci: add Android build workflow
  refactor(import): extract validation to value object
```

### Branches

```
feat/nombre-descriptivo     → Nueva funcionalidad
fix/nombre-descriptivo      → Corrección de bug
refactor/nombre-descriptivo → Refactoring
chore/nombre-descriptivo    → Tareas de mantenimiento
ci/nombre-descriptivo       → Cambios en CI/CD
```

### TypeScript

- **Strict mode** habilitado (`"strict": true`)
- Preferir `interface` sobre `type` para objetos
- Usar `type` para unions, intersections, mapped types
- Type imports: `import type { Foo } from "./foo"`
- No usar `any` (usar `unknown` + type guards si es necesario)
- Variables no usadas deben empezar con `_` (ej: `_unused`)
- Preferir `const` sobre `let`, nunca usar `var`

### ESLint + Prettier

**Web (raíz)**:

- ESLint: `eslint.config.mjs` (flat config, ESLint 9)
- Prettier: `.prettierrc` (100 chars, double quotes, trailing commas ES5)
- Ignora: `.next/`, `node_modules/`, `scripts/`, `prisma/`, `mobile/`

**Mobile**:

- ESLint: `mobile/eslint.config.js` (flat config)
- Prettier: `mobile/.prettierrc` (misma config que web)
- Ignora: `dist/`

#### Code Style

- TypeScript strict mode is enabled
- ESLint and Prettier are configured — run `npm run lint` and `npm run format:check`
- Pre-commit hooks run type-check, lint, and build automatically
