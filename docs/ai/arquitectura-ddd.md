# Principios de código, DDD y Outside-In

> Léelo antes de crear o reorganizar capas, entidades, use cases o repositorios, o al escribir código nuevo.

## 5. Principios de Código

### 5.1 SOLID

- **S** (Single Responsibility): Cada clase/función tiene una única responsabilidad
- **O** (Open/Closed): Abierto para extensión, cerrado para modificación
- **L** (Liskov Substitution): Las implementaciones son intercambiables por sus interfaces
- **I** (Interface Segregation): Interfaces pequeñas y específicas (no "god interfaces")
- **D** (Dependency Inversion): Depender de abstracciones (ports), no de implementaciones concretas

### 5.2 Clean Code

- Funciones pequeñas con un propósito claro (max ~20 líneas ideal)
- Nombres descriptivos y significativos (sin abreviaciones crípticas)
- DRY: No duplicar código. Si algo se repite 3+ veces, extraer
- Preferir composición sobre herencia
- Minimizar complejidad ciclomática
- Código autodocumentado: el nombre de la función/variable ES la documentación

### 5.3 Cuándo usar comentarios

- Explicar decisiones de negocio complejas ("por qué", no "qué")
- Documentar limitaciones de APIs externas
- Workarounds temporales (con referencia al ticket/issue)
- JSDoc para APIs públicas exportadas
- **NUNCA**: Comentar código obvio, dejar código comentado, o "TODO" sin ticket

---

## 6. Domain-Driven Design (DDD)

### Estructura de capas

```
domain/           → Entidades, Value Objects, Events, Errors, Port interfaces
                    SIN dependencias externas (ni Prisma, ni HTTP, ni React)

application/      → Use Cases, DTOs
                    Orquesta dominio. Depende solo de interfaces del dominio

infrastructure/   → Repositories concretos, Services, Adapters, HTTP clients
                    Implementa las interfaces del dominio

interfaces/       → Controllers, API Routes, UI Components, Pages
(o presentation/)   Consume use cases. Capa más externa
```

### Reglas DDD

1. Las entidades de dominio **no** tienen dependencias externas
2. Los Value Objects son **inmutables** (usar `create()` factory, constructor privado)
3. Los repositorios se definen como **interfaces** en dominio, se implementan en infraestructura
4. Los Use Cases tienen un único método `execute()` con input tipado
5. Usar Domain Errors específicos del negocio (no lanzar Error genérico)
6. La capa de infraestructura **nunca** se importa directamente desde presentación
7. La inyección de dependencias se resuelve en un **composition root** (`di/container.ts`)

### Outside-In Development

Desarrollar siempre de fuera hacia dentro:

1. **Definir interfaz pública** (API route, componente, port)
2. **Escribir test** desde la perspectiva del consumidor
3. **Implementar use case** con mocks de repositorio
4. **Implementar dominio** (entidades, value objects)
5. **Implementar infraestructura** (repositorio concreto, HTTP client)

---
