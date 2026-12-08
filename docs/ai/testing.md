# Testing

> Léelo antes de escribir o modificar tests.

## 7. Testing

### Estrategia

| Tipo              | Framework  | Directorio                | Comando                          |
| ----------------- | ---------- | ------------------------- | -------------------------------- |
| Unit tests        | Vitest     | `tests/unit/`             | `npm run test:unit`              |
| Integration tests | Vitest     | `tests/integration/`      | `npm run test:integration`       |
| E2E tests         | Playwright | `tests/e2e/` (si existe)  | `npm run test:e2e`               |
| Mobile unit       | Vitest     | `mobile/src/**/*.test.ts` | `cd mobile && npm run test:unit` |

### Reglas de Testing

1. **Mocks para TODAS las dependencias externas** (DB, HTTP, filesystem)
2. **Patrón AAA**: Arrange → Act → Assert (separar con línea en blanco)
3. **Naming**: `should[ExpectedBehavior]When[Condition]`
4. **Tests independientes**: No compartir estado mutable entre tests
5. **Un assert por test** (o asserts del mismo concepto)

### Ejemplo

```typescript
describe("LoginUseCase", () => {
  it("shouldReturnUserWhenCredentialsAreValid", async () => {
    // Arrange
    const mockAuthRepo = {
      login: vi.fn().mockResolvedValue({ user: mockUser, token: "abc" }),
    } as unknown as IAuthRepository;
    const useCase = new LoginUseCase(mockAuthRepo);

    // Act
    const result = await useCase.execute({ email: "test@test.com", password: "Pass123!" });

    // Assert
    expect(result.user.email).toBe("test@test.com");
    expect(mockAuthRepo.login).toHaveBeenCalledOnce();
  });
});
```

#### Testing

- All PRs must pass the test suite (unit + integration)
- Tests are run with Vitest (not Jest). E2E tests use Playwright and are separate
- When modifying domain entities or value objects, update corresponding tests in `tests/`
