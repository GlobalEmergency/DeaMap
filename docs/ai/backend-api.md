# Backend y rutas API

> Léelo antes de escribir o modificar rutas API, auth, permisos, audit trail o transacciones.

#### API Route Patterns (IMPORTANT)

- **Auth helpers throw, never return null**: `requireAuth()` and `requireAdmin()` throw `AuthError`. NEVER add `if (!user)` / `if (!admin)` null checks after calling them — that's dead code.
- **Transactions**: ALL multi-write DB operations MUST use `prisma.$transaction()`. Network I/O (S3, downloads) goes OUTSIDE the transaction; only DB writes go INSIDE.
- **Audit trail**: Use shared helpers from `src/lib/audit.ts` — `recordStatusChange()`, `recordFieldChange()`, `appendInternalNote()`. Do NOT create inline `aedStatusChange.create()` or `aedFieldChange.create()` calls.
- **Status changes**: Always validate with `validateStatusTransition()` from `src/lib/aed-status.ts` before changing AED status.
- **Org permissions**: Use `requireAdminOrAedPermission()` for admin DEA routes that org members with specific flags (can_edit, can_verify) should access.
- **Field allowlists**: Admin DEA PATCH uses `TRACKABLE_AED_FIELDS` + `UNTRACKED_AED_FIELDS` = `ALLOWED_AED_FIELDS` constants. Do NOT duplicate field lists.

### Backend — Seguridad

- **requireAuth** lanza `AuthError` (nunca retorna null). No necesita null-check después. **NUNCA** añadir `if (!user)` / `if (!admin)` después de requireAuth/requireAdmin — es dead code.
- **requireAdmin** envuelve requireAuth + role check. Usar en rutas admin en vez de check manual.
- **requireAdminOrAedPermission**: Permite a miembros de organización con permisos específicos (can_edit, can_verify) acceder a rutas admin de DEAs asignados a su organización. Devuelve `{ user, isGlobalAdmin, permissions }`.
- **Image proxy**: requiere auth (NO en PUBLIC_PATHS). Previene SSRF.
- **PATCH endpoints**: deben usar allowlist de campos. Previene mass-assignment. Admin DEA PATCH usa constantes `TRACKABLE_AED_FIELDS` + `UNTRACKED_AED_FIELDS` = `ALLOWED_AED_FIELDS`.
- **Rate limiting**: usar `createRateLimiter()` de `src/lib/rate-limit.ts`. No crear rate limiters artesanales.
- **API errors**: usar `apiError()` de `src/lib/api-error.ts`. No exponer `error.message` en producción.

### Backend — Transacciones y Audit Trail

- **Transacciones**: TODAS las operaciones multi-write DEBEN usar `prisma.$transaction()`. I/O de red (S3 uploads, image downloads) va FUERA de la transacción; solo DB writes van DENTRO.
- **Audit trail**: Usar helpers centralizados de `src/lib/audit.ts`:
  - `recordStatusChange(tx, params)` — registra cambios de estado de AED
  - `recordFieldChange(tx, params)` — registra cambios de campos individuales
  - `appendInternalNote(currentNotes, text, type, author)` — construye array de notas internas (compatible con JSON de Prisma)
  - Todos aceptan `AuditTxClient` interface (funciona con prisma y con tx client dentro de transacción)
- **AED Status State Machine**: Usar `validateStatusTransition()` de `src/lib/aed-status.ts` antes de cualquier cambio de estado. Transiciones válidas: DRAFT→PENDING_REVIEW→PUBLISHED→INACTIVE, PUBLISHED→PENDING_REVIEW (re-verificación), REJECTED→DRAFT.

### Backend — Permisos de Organización

- `getUserPermissionsForAed()` en `src/lib/organization-permissions.ts` verifica membresía en organización + flags (can_edit, can_verify, can_approve).
- `checkAssignmentConflict()` valida conflictos de asignación (ownership, maintenance, civil protection).
- Los permisos se basan en **flags** del `OrganizationMember` (can_edit, can_verify), no en el rol directamente.

### Backend — SES/S3 Singletons

`getS3Client()` y `getSESClient()` siguen patrón singleton (lazy init). No crear clientes por cada request.

#### Key Domain Concepts (Import Module)

- **CsvPreview**: Value Object — `create(headers: string[], sampleRows: string[][], totalRows: number)`
- **ValidationResult**: Value Object — `create(errors, warnings, stats)`, `withIssues()`, `success()`, `empty()`
- **ValidationError**: Value Object — `create({row, field, value, errorType, message, severity})`
- **ImportSession**: Entity — State machine: PREVIEW → MAPPING → VALIDATING → READY → IMPORTING → COMPLETED
- **ColumnMapping**: Value Object — Maps CSV columns to database fields
