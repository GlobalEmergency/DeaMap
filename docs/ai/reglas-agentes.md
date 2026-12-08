# Reglas para agentes IA y checklist pre-commit

> Léelo antes de dar por completada una tarea o de hacer commit.

## 1. Checklist Pre-Commit (OBLIGATORIO)

Antes de dar por completada **cualquier** tarea o hacer commit:

### Web (raíz)

```bash
npm run lint:fix        # ESLint auto-fix → debe pasar sin errores
npm run build           # Next.js build → debe completarse sin errores
```

### Mobile (`mobile/`)

```bash
cd mobile
npm run lint            # ESLint → debe pasar sin errores
npm run type-check      # TypeScript → debe compilar sin errores
npm run build           # Vite build → debe generar dist/index.html
```

**No se puede completar ninguna tarea sin que estos comandos pasen.** Si un comando falla, corregir el error antes de continuar.

### Validación rápida (ambos proyectos)

```bash
npm run validate        # format:check + lint + type-check (solo web)
```

---

## 13. Reglas Clave para Agentes IA (Resumen Ejecutivo)

### SIEMPRE hacer:

- Ejecutar `npm run lint:fix` y `npm run build` antes de dar por terminada una tarea
- En mobile: ejecutar también `npm run lint` y `npm run type-check`
- Seguir SOLID, DDD y Clean Architecture en todo código nuevo
- Usar mocks en tests, patrón AAA, naming descriptivo
- Conventional Commits para mensajes de commit
- Verificar que las migraciones no son destructivas

### NUNCA hacer:

- Modificar migraciones existentes de Prisma
- Usar `any` en TypeScript (usar `unknown` + type guards)
- Importar implementaciones concretas desde capas superiores (violar DIP)
- Dejar código comentado o TODOs sin ticket
- Crear archivos innecesarios (preferir editar existentes)
- Hacer commit sin que lint y build pasen

### Prioridades:

1. **Corrección**: El código funciona correctamente
2. **Seguridad**: Sin vulnerabilidades (OWASP top 10)
3. **Simplicidad**: La solución más simple que funcione
4. **Mantenibilidad**: Código limpio, testeable, documentado por nombres
5. **Performance**: Solo optimizar cuando sea necesario y medido
