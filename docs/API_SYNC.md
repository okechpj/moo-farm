# Moo Farm API Reference — Offline-First & Sync (`/api/v1/farms/:farmId/sync`)

All endpoints require `Authorization: Bearer <accessToken>` and active farm membership (`requireFarmMembership`).

## Endpoints

| Method | Endpoint | Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/sync` | Per-mutation RBAC | Batch-apply up to 100 queued offline mutations (`Animal`, `MilkProduction`, `Customer`, `MilkDelivery`, `Payment`) in FIFO order with idempotency (`clientMutationId`), RBAC checks, and optimistic version-conflict detection (`baseVersion`). |
| `GET` | `/sync/pull` | Per-entity `*.view` | Pull farm-scoped snapshot (or incremental changes since `?since=<ISO-8601>`) filtered strictly by caller RBAC permissions (hides `payments`, customer balances, and cow purchase prices from unauthorized assistants). |
| `GET` | `/sync/history` | Farm member (`audit.view` sees all) | List recent `SyncOperation` rows (applied, conflicts, and rejections) for diagnostics. |

## `POST /sync` Request & Result Semantics

```json
{
  "deviceId": "web-a1b2c3...",
  "mutations": [
    {
      "clientMutationId": "9a1c...",
      "entityType": "MilkProduction",
      "entityId": "44d1...",
      "operation": "CREATE",
      "baseVersion": 1,
      "payload": {
        "animalId": "...",
        "recordDate": "2026-12-14",
        "session": "MORNING",
        "quantityLitres": 12.5
      }
    }
  ]
}
```

Each item in `data.results` returns:
- `status: "APPLIED"` — Mutation applied (or previously applied when `alreadyProcessed: true`).
- `status: "CONFLICT"` — Optimistic concurrency mismatch (`VERSION_CONFLICT` when `baseVersion !== server.version`) or domain uniqueness conflict (e.g., duplicate milking session or duplicate cow tag).
- `status: "REJECTED"` — Permission denied (`FORBIDDEN`), validation error (`VALIDATION_ERROR`), missing target (`NOT_FOUND`), or business rule rejection.

Every processed mutation is persisted in `sync_operations` with a unique constraint on `(farm_id, client_mutation_id)` so retries are strictly idempotent.
