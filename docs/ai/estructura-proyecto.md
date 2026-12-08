# Estructura del proyecto y stack

> Léelo antes de añadir carpetas o módulos, o si no sabes dónde va un fichero.

### Architecture

#### Tech Stack

- **Framework**: Next.js 15 (App Router)
- **ORM**: Prisma with PostgreSQL + PostGIS
- **Auth**: JWT tokens via `jose` library, bcrypt for passwords
- **Maps**: Leaflet with MarkerCluster
- **Testing**: Vitest (unit/integration), Playwright (e2e)

#### Directory Structure

```
src/
├── app/              # Next.js App Router (pages + API routes)
├── components/       # React components
├── lib/              # Shared utilities (db, jwt, auth, etc.)
│   ├── auth.ts       # Auth: requireAuth, requireAdmin, requireAdminOrAedPermission
│   ├── audit.ts      # Audit trail: recordStatusChange, recordFieldChange, appendInternalNote
│   ├── aed-status.ts # Status state machine: validateStatusTransition
│   └── organization-permissions.ts # Org permissions: getUserPermissionsForAed
├── import/           # DDD module for CSV import
│   ├── domain/       # Entities, Value Objects, Repository interfaces
│   ├── application/  # Use Cases
│   └── infrastructure/ # Prisma implementations
├── batch/            # Batch processing system
└── types/            # TypeScript type definitions

prisma/
├── schema.prisma     # Database schema
├── migrations/       # Prisma migrations (NEVER modify existing ones)
└── seed-dummy.ts     # Dummy data seeder for branch databases

scripts/
├── migrate.js        # Migration runner with branch database support
└── branch-database.js # Branch-specific database management
```

## 8. Estructura del Proyecto

```
DeaMap/
├── src/                        # Web app (Next.js 15)
│   ├── app/                    # App Router (pages + API routes)
│   ├── components/             # React components
│   ├── lib/                    # Shared utilities (db, jwt, auth)
│   │   ├── auth.ts             # Auth helpers (requireAuth, requireAdmin, requireAdminOrAedPermission)
│   │   ├── audit.ts            # Audit trail helpers (recordStatusChange, recordFieldChange, appendInternalNote)
│   │   ├── aed-status.ts       # AED status state machine (validateStatusTransition)
│   │   └── organization-permissions.ts  # Org permission checks (getUserPermissionsForAed, checkAssignmentConflict)
│   ├── import/                 # DDD module: CSV import
│   │   ├── domain/
│   │   ├── application/
│   │   └── infrastructure/
│   ├── batch/                  # Batch processing system
│   └── types/                  # TypeScript type definitions
│
├── mobile/                     # Mobile app (Ionic React + Capacitor)
│   └── src/
│       ├── domain/             # Models + Port interfaces (puro TS)
│       ├── application/        # Use Cases + DTOs
│       ├── infrastructure/     # HTTP client, repositories, storage
│       └── presentation/       # Pages, components, hooks, navigation
│
├── prisma/
│   ├── schema.prisma           # Database schema (PostgreSQL + PostGIS)
│   └── migrations/             # NUNCA modificar migraciones existentes
│
├── scripts/                    # Utilidades y scripts de mantenimiento
├── tests/                      # Tests web (unit + integration)
└── .github/
    ├── workflows/              # GitHub Actions CI/CD
    └── dependabot.yml          # Dependency updates automation
```
