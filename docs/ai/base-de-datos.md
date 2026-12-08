# Base de datos (Prisma + PostgreSQL + PostGIS)

> Léelo antes de crear o modificar migraciones, el esquema Prisma o la base de datos de rama.

## 10. Base de Datos (Prisma + PostgreSQL + PostGIS)

### Reglas de Migraciones (CRÍTICO)

1. **NUNCA** modificar una migración existente (Prisma verifica checksums → rompe producción)
2. **NUNCA** usar `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, `DELETE FROM` sin aprobación explícita
3. Usar `IF NOT EXISTS` / `IF EXISTS` guards donde sea posible
4. Nuevas columnas deben tener `DEFAULT` sensible
5. El CI (`migration-safety` job) detecta operaciones destructivas automáticamente
6. Las migraciones se ejecutan alfabéticamente por nombre de directorio

### Comandos de Base de Datos

```bash
npm run db:migrate:dev    # Crear nueva migración (desarrollo)
npm run db:migrate        # Aplicar migraciones (producción)
npm run db:studio         # Abrir Prisma Studio (GUI)
npm run db:seed:dummy     # Seed con datos de prueba (500 DEAs)
npm run db:branch:check   # Verificar base de datos de branch
```

### Branch Database System

Las ramas feature en Vercel obtienen bases de datos PostgreSQL aisladas:

- Gestionadas por `scripts/branch-database.js` y `scripts/migrate.js`
- Seed automático con 500 DEAs y usuarios de prueba
- Credenciales test: `admin@deamap.es` / `123456`

#### Database Migrations (CRITICAL)

- **NEVER** create migrations that drop tables, columns, indexes, or constraints without explicit approval
- **NEVER** modify an existing migration file — Prisma verifies checksums and this will break production deployments
- **NEVER** use `DELETE FROM`, `TRUNCATE`, or `ALTER COLUMN ... TYPE` in migrations without explicit approval
- All new migrations must use `IF NOT EXISTS` / `IF EXISTS` guards where possible
- New migrations adding columns must use sensible `DEFAULT` values to avoid breaking existing rows
- The CI pipeline (`migration-safety` job) automatically detects destructive operations and blocks/warns on PRs
- When creating migrations that depend on other tables, verify the execution order (Prisma runs migrations alphabetically by directory name)

#### Branch Database System

- Feature branches on Vercel get isolated PostgreSQL databases
- Managed by `scripts/branch-database.js` and `scripts/migrate.js`
- New branch databases are seeded with 500 dummy DEAs and test users
- Test credentials: `admin@deamap.es` / `123456`
