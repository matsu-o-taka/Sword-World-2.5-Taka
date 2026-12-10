# Wordbreak de jugador contra objetivos no poseídos — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir que un jugador cancele efectos con Wordbreak sobre actores que no posee, mediante una operación de relay `cancel` que el GM revalida y ejecuta con su autoridad.

**Architecture:** El servicio de efectos gana `cancelSw25Effect` (reglas + borrado, sin conocer el relay). El relay transporta `cancel` y aplica autorización específica (lanzador poseído, con el ítem del mecanismo, objetivo visible). `activateWordbreak` conserva su flujo y solo cambia la persistencia: una petición `cancel` cuyo ack es el resultado autoritativo.

**Tech Stack:** Foundry VTT v14, ES modules (`module/**/*.mjs`), tests headless con `node` y `assert/strict`, `npm run check`.

**Spec:** `modules/sw25-taka/docs/superpowers/specs/2026-12-06-wordbreak-player-cancellation-relay-design.md`

## Global Constraints

- No hacer commits, push ni release sin autorización (`modules/sw25-taka/AGENTS.md`).
- No modificar archivos fuera del alcance: relay, servicio de cancelación, `wordbreak.mjs`, `spell-effects.mjs`, tests afectados, documentación.
- No cambiar `apply`/`remove`/`toggle`/`refresh`/`set-duration` ni D1 para esas operaciones.
- No tocar stacking, hechizos, compendios ni Ancient Blue.
- Windows/PowerShell: sin utilidades Unix; usar `Select-String`, `Get-Content`, `Select-Object`.
- Los informes van en `reports/sw25-taka/`, nunca dentro del módulo.
- `npm run check` debe terminar con EXIT 0 antes de la validación en vivo.
- Foundry Portable debe quedar detenido y el mundo sin residuos al terminar la validación.

## Review Focus

- Un jugador pide `cancel` sobre un efecto `gmOnly`: el GM debe rechazarlo (`not-eligible`) sin revelar ni borrar nada.
- Lanzador borrado o cambiado entre la tirada y la petición: `caster-not-found`, sin escritura.
- Efecto con SV no registrado y sin `recoveredSuccessValue`: `missing-success-value`, sin tratar el SV como 0.
- Efecto `/Space` con una representación en un token no vinculado: el GM debe incluirla en el grupo de borrado.
- `attemptSuccessValue` negativo, no entero o no numérico; `mechanism` desconocido; `automaticSuccess` ausente o no booleano: rechazo sin escritura.

---

### Task 1: Servicio de cancelación y helper Instant/X

**Files:**
- Create: `modules/sw25-taka/module/effects/effect-cancellation-service.mjs`
- Modify: `modules/sw25-taka/module/rules/spell-effects.mjs` (añadir `effectInstantX`)
- Modify: `modules/sw25-taka/module/rules/wordbreak.mjs` (usar `effectInstantX`; eliminar `instantXFor`)
- Create: `modules/sw25-taka/scripts/effect-cancellation-service.test.mjs`
- Modify: `modules/sw25-taka/package.json` (añadir el test a `check`)

**Interfaces:**
- Consumes: `collectCancellationCandidates(actor, mechanism, instantXFor, { includeGmOnly })`, `resolveCancellationAttempt({ mechanism, attemptSuccessValue, system, automaticSuccess, instantX, effectSuccessValue })`, `effectRecordedSuccessValue(system)`, `isSharedSpaceEffect(system)`, `collectCancellationRemovalGroup(declared, actors)`, `removeSw25Effect(actor, effectId, { notify })`, `resolveSw25BaseActor(actor)`, `sw25ActorFromToken(token)`, `SW25_CANCELLATION_MECHANISMS`.
- Produces:
  - `effectInstantX(effect: object) -> boolean` en `spell-effects.mjs`.
  - `cancelSw25Effect(actor, payload, { notify = false, includeGmOnly = false, remove = removeSw25Effect } = {}) -> Promise<CancelResult>` en `effect-cancellation-service.mjs`, con `payload = { effectId, mechanism, attemptSuccessValue, automaticSuccess, recoveredSuccessValue }`.
    - `automaticSuccess` es **obligatorio y booleano**; ni el relay ni el servicio aceptan su ausencia.
    - **Precedencia del SV pasivo:** si `effectRecordedSuccessValue(effect.system)` devuelve un entero, ese valor es la única autoridad para la comparación. `recoveredSuccessValue` se ignora en ese caso (nunca puede sustituir un SV persistido válido). Solo cuando el SV persistido es `null` se usa `recoveredSuccessValue` (entero ≥ 0). Si no existe ninguno de los dos → `missing-success-value`.
  - `CancelResult`:
    - `{ ok: true, code: "cancelled", reason: string, effectId, effectSuccessValue?: number, removedCount: number, failedCount: 0 }`
    - `{ ok: true, code: "resisted", reason: string, effectId, effectSuccessValue: number }`
    - `{ ok: false, code: "not-gm"|"no-effect"|"invalid-mechanism"|"invalid-request"|"not-eligible"|"missing-success-value"|string, error: string, failedCount?: number, removedCount?: number }`

- [x] **Step 1: Escribir el test que falla**

Crear `scripts/effect-cancellation-service.test.mjs` con dobles mínimos: `globalThis.game = { user: { isGM: true }, actors: [], items: new Map() }`, `globalThis.canvas = { tokens: { placeables: [] } }`, `globalThis.foundry = { utils: { escapeHTML: String, fromUuidSync: () => null } }`, y un `MockActor` con `uuid`, `effects`, `system`. Importar `cancelSw25Effect` dinámicamente (`await import(...)`) después de definir los globals.

Casos y aserciones:

```js
// elegibilidad recalculada
const permanent = actorWith([effect("perm", { durationScale: "permanent", successValue: 1 })]);
assert.equal((await cancel(permanent, "perm", 99)).code, "not-eligible");
// comparación estricta y empate
assert.equal((await cancel(minutes, "m", 10)).code, "resisted");   // SV 10 vs 10
assert.equal((await cancel(minutes, "m", 11)).code, "cancelled");
// precedencia: el SV persistido manda y el recuperado se ignora
const persisted10 = actorWith([effect("p10", { successValue: 10, successValueSource: "check" })]);
assert.equal((await cancel(persisted10, "p10", 5, { recoveredSuccessValue: 1 })).code, "resisted");
assert.equal((await cancel(persisted10, "p10", 5, { recoveredSuccessValue: 1 })).effectSuccessValue, 10);
// doble 6 cancela sin SV registrado
assert.equal((await cancel(unrecorded, "u", 0, { automaticSuccess: true })).code, "cancelled");
// SV no registrado sin recuperado
assert.equal((await cancel(unrecorded, "u", 12)).code, "missing-success-value");
// SV recuperado se usa solo cuando no hay persistido
assert.equal((await cancel(unrecorded, "u", 12, { recoveredSuccessValue: 13 })).code, "resisted");
// automaticSuccess obligatorio y booleano
assert.equal((await cancel(minutes, "m", 11, { automaticSuccess: undefined })).code, "invalid-request");
assert.equal((await cancel(minutes, "m", 11, { automaticSuccess: "true" })).code, "invalid-request");
// gmOnly excluido por defecto, incluido con includeGmOnly
assert.equal((await cancel(gmOnly, "secret", 99)).code, "not-eligible");
assert.equal((await cancel(gmOnly, "secret", 99, { includeGmOnly: true })).code, "cancelled");
// Instant/X por origen
assert.equal((await cancel(instantX, "instant", 11)).code, "cancelled");
// /Space agrupa por castId; /All no
// spaceDeclared = actorWith([effect("space-a", { castId: "cast-x", effectScope: "space", successValue: 1 })]);
// spaceOther    = actorWith([effect("space-b", { castId: "cast-x", effectScope: "space", successValue: 1 })]);
// game.actors = [spaceDeclared, spaceOther];
const spaceCalls = [];
const spaceResult = await cancel(spaceDeclared, "space-a", 11, {
  remove: async (_owner, effectId) => { spaceCalls.push(effectId); return { ok: true, code: "removed", effectId }; }
});
assert.deepEqual(spaceCalls.sort(), ["space-a", "space-b"]);
assert.equal(spaceResult.removedCount, 2);
// fallo de remove propaga el código y el conteo
assert.deepEqual(await cancel(minutes, "m", 11, { remove: async () => ({ ok: false, code: "write-failed", error: "x" }) }),
  { ok: false, code: "write-failed", error: "x", removedCount: 0, failedCount: 1 });
// /Space parcial: una representación se borra, otra falla; se conserva el código real
const calls = [];
const partial = await cancel(spaceDeclared, "space-a", 11, {
  remove: async (owner, effectId) => {
    calls.push(effectId);
    return effectId === "space-a"
      ? { ok: true, code: "removed", effectId }
      : { ok: false, code: "write-failed", error: "second representation blocked" };
  }
});
assert.deepEqual(calls.sort(), ["space-a", "space-b"], "intenta borrar todas las representaciones");
assert.deepEqual(partial, { ok: false, code: "write-failed", error: "second representation blocked", removedCount: 1, failedCount: 1 });
// sin GM
game.user.isGM = false;
assert.equal((await cancel(minutes, "m", 11)).code, "not-gm");
```

El helper se define así (inyecta un `remove` de prueba por defecto, así ningún caso unitario escribe documentos reales):

```js
const okRemove = async (_owner, effectId) => ({ ok: true, code: "removed", effectId });
function cancel(actor, effectId, attempt, extra = {}) {
  const { remove = okRemove, includeGmOnly = false, ...payload } = extra;
  return cancelSw25Effect(actor, {
    effectId, mechanism: "wordbreak", attemptSuccessValue: attempt, automaticSuccess: false, ...payload
  }, { remove, includeGmOnly });
}
```

`extra` puede sobrescribir `automaticSuccess` con `undefined` para probar el rechazo. El helper `effect(id, system)` usa por defecto `durationScale: "minutes"`, `successValue: 10`, `successValueSource: "check"`, `isMagical: false`; `unrecorded` usa `successValueSource: null` y `minutes` usa un SV registrado. La escritura real se cubre en la integración de Task 2. Importar `cancelSw25Effect` con `await import(...)` después de definir los globals.

Incluir también `attemptSuccessValue` inválido (`-1`, `1.5`, `"12"`) → `invalid-request`; `mechanism` desconocido → `invalid-mechanism`; efecto inexistente → `no-effect`.

- [x] **Step 2: Ejecutar el test y verificar que falla**

Run: `node scripts/effect-cancellation-service.test.mjs`
Expected: FAIL con `ERR_MODULE_NOT_FOUND` (el módulo no existe).

- [x] **Step 3: Implementar `effectInstantX` en `spell-effects.mjs`**

Mover el cuerpo de `instantXFor` de `wordbreak.mjs`:

```js
export function effectInstantX(effect) {
  const origin = effect?.origin ?? effect?.system?.origin;
  let item = origin && typeof game?.items?.get === "function" ? game.items.get(origin) : null;
  if (!item && origin) {
    try { item = foundry?.utils?.fromUuidSync?.(origin) ?? null; } catch { item = null; }
  }
  return item ? isInstantXSpell(item) : false;
}
```

En `wordbreak.mjs`: importar `effectInstantX` y pasar `effectInstantX` a `collectCancellationCandidates`; borrar `instantXFor`.

- [x] **Step 4: Implementar `cancelSw25Effect`**

En `module/effects/effect-cancellation-service.mjs`, con los imports indicados en Interfaces. Orden interno:

1. `if (game?.user?.isGM !== true) return { ok: false, code: "not-gm", error: "Cancellation requires GM authority." };`
2. Validar `mechanism ∈ SW25_CANCELLATION_MECHANISMS`; `attemptSuccessValue` entero ≥ 0; `automaticSuccess` **obligatorio y booleano** (`typeof automaticSuccess !== "boolean"` → `invalid-request`, incluida su ausencia); `recoveredSuccessValue` entero ≥ 0 si existe. Código `invalid-mechanism` / `invalid-request`.
3. `const effect = [...(actor?.effects ?? [])].find(e => e?.id === payload.effectId)`; si no, `no-effect`.
4. `collectCancellationCandidates(actor, mechanism, effectInstantX, { includeGmOnly })`; localizar el candidato por id; si no es elegible, `not-eligible` con `eligibility.reasons.join(" ")`.
5. Resolver el SV pasivo con precedencia explícita:
   ```js
   const recorded = effectRecordedSuccessValue(effect.system);
   const reDetermined = recorded === null
     && Number.isInteger(payload.recoveredSuccessValue) && payload.recoveredSuccessValue >= 0
     ? payload.recoveredSuccessValue
     : undefined;
   ```
   Llamar `resolveCancellationAttempt({ mechanism, attemptSuccessValue, system: effect.system, automaticSuccess, instantX: effectInstantX(effect), effectSuccessValue: reDetermined })`. Un SV persistido válido nunca se sustituye por `recoveredSuccessValue`.
6. Si `needsSuccessValue` → `missing-success-value` con el `reason`.
7. Si no `cancelled` → `{ ok: true, code: "resisted", reason: attempt.reason, effectId, effectSuccessValue: attempt.effectSuccessValue }`.
8. Si `cancelled`: enumerar actores para `/Space` (mismo criterio que el antiguo `cancellationRemovalOwners`: `game.actors` + `canvas.tokens.placeables.map(sw25ActorFromToken)` + actor declarado, deduplicado por `uuid`), `collectCancellationRemovalGroup({ target: actor, effect }, owners)`, y **recorrer todos los miembros intentando `remove(member.target, member.effect.id, { notify })` aunque uno falle** (no detenerse en el primer fallo). Acumular `removed` y `failures`.
9. Devolver `cancelled` con `removedCount = removed.length`/`failedCount: 0`; si hay fallos, `{ ok: false, code: fallos[0].result.code, error: fallos[0].result.error, removedCount, failedCount: fallos.length }`, conservando el código real de la primera escritura fallida.

- [x] **Step 5: Ejecutar el test nuevo y los de Wordbreak**

Run: `node scripts/effect-cancellation-service.test.mjs`
Expected: PASS.
Run: `node scripts/wordbreak.test.mjs`
Expected: PASS (el refactor de `effectInstantX` no cambia el comportamiento).

- [x] **Step 6: Registrar el test en `npm run check`**

Añadir `node scripts/effect-cancellation-service.test.mjs` después de `node scripts/effect-cancellation.test.mjs` en el script `check` de `package.json`. No hacer commit (política del proyecto).

---

### Task 2: Operación `cancel` en el relay y autorización

**Files:**
- Modify: `modules/sw25-taka/module/effects/effect-relay.mjs`
- Test: `modules/sw25-taka/scripts/wordbreak-effect-service.test.mjs`

**Interfaces:**
- Consumes: `cancelSw25Effect` (Task 1).
- Produces:
  - Operación `"cancel"` aceptada por `requestSw25EffectOperation`.
  - Ack ok con `status`/`code` `"cancelled"` o `"resisted"`, más `reason`, `removedCount`, `failedCount`, `effectSuccessValue`.
  - Rechazos: `invalid-mechanism`, `invalid-request`, `caster-not-found`, `not-owner` (lanzador), `missing-mechanism-item`, `target-not-visible`.

- [x] **Step 1: Escribir el test de integración que falla**

En `wordbreak-effect-service.test.mjs`, ajustar primero los fixtures (esto forma parte del test):

```js
class MockActor {
  constructor(id, name = id, ownership = { default: 0, "player-1": 3 }) {
    // ...
    this.ownership = ownership;
  }
}
```

En `resetWorld()`: `caster = new MockActor("caster", "Caster", { default: 0, "player-1": 3 });`, `target = new MockActor("target", "Target", { default: 2, "gm-user": 3 });`, y añadir al caster el ítem:

```js
caster.items.push({ name: "Wordbreak", type: "feat", system: { sourceUrl: "https://sw25.wikidot.com/feat:wordbreak" } });
```

Importar `requestSw25EffectOperation` desde `../module/effects/effect-relay.mjs`. Añadir el bloque:

```js
// E5-1: un jugador cancela un efecto sobre un actor que solo puede observar.
{
  resetWorld();
  const selected = addEffect(target, "unowned-selected", { successValue: 10 });
  addEffect(target, "unowned-other", { successValue: 1 });
  currentUser.id = "player-1";
  currentUser.isGM = false;
  const result = await requestSw25EffectOperation("cancel", {
    actorUuid: target.uuid,
    effectId: selected.id,
    casterUuid: caster.uuid,
    mechanism: "wordbreak",
    attemptSuccessValue: 12,
    automaticSuccess: false
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, "cancelled");
  assert.deepEqual(selected.deleteCalls, ["gm-user"]);
  assert.deepEqual(target.effects.map(effect => effect.id), ["unowned-other"]);
}
```

Negativos (mismo patrón, comprobando `result.ok === false` y `code`; en cada uno, el efecto del objetivo debe seguir existiendo):

- `casterUuid: "Actor.does-not-exist"` → `caster-not-found`, y el efecto no se modifica ni se elimina.
- `target.ownership = { default: 0, "gm-user": 3 }` → `target-not-visible`.
- caster sin el ítem (`caster.items = []`) → `missing-mechanism-item`.
- caster con `ownership = { default: 0, "gm-user": 3 }` → `not-owner`.
- efecto `gmOnly: true` → `not-eligible` (y sigue existiendo).
- `mechanism: "hex"` → `invalid-mechanism`.
- `attemptSuccessValue: -1` → `invalid-request`.
- `automaticSuccess` ausente (el campo no se envía) → `invalid-request`.
- `automaticSuccess: "true"` (string) → `invalid-request`.

- [x] **Step 2: Ejecutar el test y verificar que falla**

Run: `node scripts/wordbreak-effect-service.test.mjs`
Expected: FAIL — el relay responde `invalid-operation` o `not-owner`.

- [x] **Step 3: Implementar la operación en el relay**

En `effect-relay.mjs`:

- Importar `cancelSw25Effect` y `SW25_CANCELLATION_MECHANISMS`; `isWordbreakFeat`, `isDispelMagicSpell` desde `./effect-cancellation.mjs` (este módulo ya es importado por `wordbreak.mjs`; no hay ciclo con el relay).
- `const CANCELLATION_OPERATION = "cancel";`
- `const RELAY_OPERATIONS = [...SW25_EFFECT_OPERATIONS, CANCELLATION_OPERATION];`
- Sustituir las dos comprobaciones `SW25_EFFECT_OPERATIONS.includes(operation)` por `RELAY_OPERATIONS.includes(operation)`.
- `OPERATION_FIELDS.set("cancel", ["actorUuid", "effectId", "casterUuid", "mechanism", "attemptSuccessValue", "automaticSuccess", "recoveredSuccessValue"])`.
- Nueva función:

```js
async function authorizeCancellationRequest(request, sender, targetActor) {
  if (!SW25_CANCELLATION_MECHANISMS.includes(request.mechanism)) {
    return { ok: false, code: "invalid-mechanism", error: `Unknown cancellation mechanism "${String(request.mechanism)}".` };
  }
  if (!Number.isInteger(request.attemptSuccessValue) || request.attemptSuccessValue < 0) {
    return { ok: false, code: "invalid-request", error: "attemptSuccessValue must be a non-negative integer." };
  }
  if (typeof request.automaticSuccess !== "boolean") {
    return { ok: false, code: "invalid-request", error: "automaticSuccess is required and must be a boolean." };
  }
  if (request.recoveredSuccessValue !== undefined
    && (!Number.isInteger(request.recoveredSuccessValue) || request.recoveredSuccessValue < 0)) {
    return { ok: false, code: "invalid-request", error: "recoveredSuccessValue must be a non-negative integer when present." };
  }
  const caster = await resolveEffectActor(request.casterUuid);
  if (!caster) return { ok: false, code: "caster-not-found", error: "The Wordbreak caster could not be resolved." };
  if (!requesterOwnsEffectActor(caster, sender)) {
    return { ok: false, code: "not-owner", error: "The requesting user does not own the casting actor." };
  }
  const hasItem = [...(caster.items ?? [])].some(item => request.mechanism === "wordbreak"
    ? isWordbreakFeat(item)
    : isDispelMagicSpell(item));
  if (!hasItem) {
    return { ok: false, code: "missing-mechanism-item", error: "The casting actor does not have the required feat or spell." };
  }
  if (!targetActor?.testUserPermission?.(sender, "OBSERVER")) {
    return { ok: false, code: "target-not-visible", error: "The requesting user cannot observe the target actor." };
  }
  return { ok: true };
}
```

- En `processEffectRequest`, tras resolver `actor`:

```js
if (operation === CANCELLATION_OPERATION) {
  const authorization = await authorizeCancellationRequest(request, sender, actor);
  if (!authorization.ok) { await rejectEffectRequest(requestId, requesterId, makeAck({ ...authorization, status: "rejected" })); return; }
} else if (!requesterOwnsEffectActor(actor, sender)) { /* rechazo not-owner existente */ }
```

Conservar exactamente el rechazo `not-owner` actual para las demás operaciones.

- `executeEffectOperationLocally(operation, request, { notify, actor, includeGmOnly = isGmClient() })`: rama

```js
if (operation === CANCELLATION_OPERATION) {
  const { actorUuid, ...payload } = request;
  result = await cancelSw25Effect(actor, payload, { notify, includeGmOnly });
  if (result.ok) return { status: result.code, ...result };
  return result;
}
```

- El handler de socket llama `executeEffectOperationLocally(operation, request, { notify: false, actor, includeGmOnly: false })` (un jugador nunca recibe `gmOnly`).
- Añadir al ack de `processEffectRequest`: `reason`, `removedCount`, `failedCount`, `effectSuccessValue`.
- `normalizeAck`: aceptar `"cancelled"` y `"resisted"` como estados ok y devolver esos campos.

- [x] **Step 4: Ejecutar los tests**

Run: `node scripts/wordbreak-effect-service.test.mjs`
Expected: PASS (los positivos y negativos nuevos; los casos GM locales siguen pasando).

- [x] **Step 5: Verificar que no se rompió el relay existente**

Run: `node scripts/effects-relay.test.mjs`
Expected: PASS.

---

### Task 3: `activateWordbreak` persiste con `cancel`

**Files:**
- Modify: `modules/sw25-taka/module/rules/wordbreak.mjs`
- Modify: `modules/sw25-taka/scripts/wordbreak.test.mjs`
- Modify: `modules/sw25-taka/scripts/wordbreak-effect-service.test.mjs`

**Interfaces:**
- Consumes: operación `"cancel"` y su ack (Task 2).
- Produces: `activateWordbreak` envía `{ actorUuid, effectId, casterUuid, mechanism: "wordbreak", attemptSuccessValue, automaticSuccess, recoveredSuccessValue? }` cuando la comparación local da `cancelled`; el ack decide el resultado final.

- [x] **Step 1: Actualizar el test puro para que falle**

En `wordbreak.test.mjs`:

- Cambiar el mock `operation` para registrar y responder al contrato `cancel`:

```js
const cancelCalls = [];
const operation = async (action, payload) => {
  if (action === "cancel") {
    cancelCalls.push(payload);
    const owner = game.actors.find(candidate => candidate.uuid === payload.actorUuid);
    const index = owner?.effects.findIndex(item => item.id === payload.effectId) ?? -1;
    if (!owner || index < 0) return { ok: false, code: "no-effect" };
    owner.effects.splice(index, 1);
    return { ok: true, code: "cancelled", reason: "SV ...: the effect is cancelled.", removedCount: 1, failedCount: 0 };
  }
  return { ok: false, code: "invalid-operation" };
};
```

- En el primer caso de activación, afirmar:

```js
const call = cancelCalls.at(-1);
assert.equal(call.mechanism, "wordbreak");
assert.equal(call.attemptSuccessValue, 12);
assert.equal(call.casterUuid, caster.uuid);
assert.equal(call.effectId, "eligible");
```

- En el caso `/Space` (líneas 212–222), sustituir la aserción sobre `second.effects` por:

```js
assert.equal(cancelCalls.at(-1).effectId, "space-1", "una sola petición sobre el efecto declarado");
```

La agrupación `/Space` ya está cubierta por `effect-cancellation-service.test.mjs` (Task 1).

- En `wordbreak-effect-service.test.mjs`, actualizar las aserciones del jugador (líneas 290–312):

```js
assert.equal(request.payload.operation, "cancel");
assert.deepEqual(request.payload.request, {
  actorUuid: target.uuid,
  effectId: selected.id,
  casterUuid: caster.uuid,
  mechanism: "wordbreak",
  attemptSuccessValue: 12,
  automaticSuccess: false
});
const ack = socketEmissions.find(emission => emission.payload.action === "effect-ack");
assert.equal(ack.payload.status, "cancelled");
assert.equal(ack.payload.code, "cancelled");
```

- [x] **Step 2: Ejecutar y verificar que falla**

Run: `node scripts/wordbreak.test.mjs`
Run: `node scripts/wordbreak-effect-service.test.mjs`
Expected: FAIL — las llamadas siguen siendo `remove` por miembro.

- [x] **Step 3: Cambiar el tramo de persistencia en `wordbreak.mjs`**

Sustituir el bloque `if (attempt.cancelled) { ... }` por:

```js
if (attempt.cancelled) {
  const outcome = await effectOperation("cancel", {
    actorUuid: freshTarget.uuid,
    effectId: chosen.effect.id,
    casterUuid: actor?.uuid ?? null,
    mechanism: "wordbreak",
    attemptSuccessValue: successValue,
    automaticSuccess,
    ...(recovered === undefined ? {} : { recoveredSuccessValue: recovered })
  });
  if (outcome?.ok === true && outcome.code === "cancelled") {
    cancelled = true;
    outcomeText = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : attempt.reason;
  } else if (outcome?.ok === true && outcome.code === "resisted") {
    outcomeText = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : "the effect was not cancelled.";
  } else {
    outcomeText = "The cancellation check succeeded, but authoritative effect removal did not complete.";
    removalText = ` Removal failed for ${Number(outcome?.failedCount ?? 1)} representation(s).`;
  }
}
```

Eliminar `cancellationRemovalOwners` y `removeMembers`; quitar imports que queden sin uso (`collectCancellationRemovalGroup`, `isSharedSpaceEffect`, `resolveSw25BaseActor`). Mantener `resolveCancellationAttempt` para la comparación local y `effectInstantX` para `candidatesFor`.

En `activateWordbreak`, `automaticSuccess` ya es el booleano calculado (`rollResult?.automaticSuccess === true`), por lo que la petición `cancel` siempre incluye el campo con un booleano; nunca se envía ausente.

- [x] **Step 4: Ejecutar los tests**

Run: `node scripts/wordbreak.test.mjs`
Run: `node scripts/wordbreak-effect-service.test.mjs`
Run: `node scripts/feat-actions.test.mjs`
Expected: PASS.

---

### Task 4: Documentación y validación estática

**Files:**
- Modify: `modules/sw25-taka/module/effects/effect-relay.mjs` (comentario de cabecera)
- Modify: `modules/sw25-taka/docs/superpowers/specs/2026-12-06-wordbreak-player-cancellation-relay-design.md` (estado)
- Modify: `reports/wordbreak-functional-verification.md` (nota en §7.1)
- Modify: `reports/sw25-taka/2026-12-01-pending-live-validations-registry.md` (solo si la validación en vivo termina en esta sesión; si no, Task 5)

**Interfaces:**
- Consumes: implementación de Tasks 1–3.
- Produces: documentación coherente con el nuevo contrato.

- [x] **Step 1: Actualizar el comentario de cabecera del relay**

Documentar que `cancel` es la única operación que no exige OWNER sobre el actor objetivo, y por qué: revalida elegibilidad y comparación en el GM, exige OWNER sobre el lanzador, el ítem del mecanismo y visibilidad del objetivo.

- [x] **Step 2: Actualizar §7.1 del informe de Wordbreak**

Sustituir la afirmación de que el relay “no requiere ownership del actor” por la política actual: D1 exige OWNER para las operaciones CRUD; `cancel` (E5-1) exige OWNER del lanzador + ítem + visibilidad del objetivo, y el GM revalida la cancelación. Referenciar la spec.

- [x] **Step 3: Marcar la spec como implementada**

Cambiar `Estado: propuesta (pendiente de aprobación)` por `Estado: implementada (2026-12-06)`.

- [x] **Step 4: Ejecutar la validación completa**

Run: `npm run check`
Expected: EXIT CODE 0.

---

### Task 5: Validación en vivo de dos clientes y limpieza

**Files:**
- Create: `temp/sw25-cdp/e51-*.js` (scripts de prueba)
- Create: `temp/sw25-cdp/e51-*.out.json` (evidencia)
- Create: `reports/sw25-taka/2026-12-06-e5-1-wordbreak-cancellation-relay.md`
- Modify: `reports/sw25-taka/2026-12-01-pending-live-validations-registry.md`

**Interfaces:**
- Consumes: sistema desplegado en `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka\`.
- Produces: evidencia de que el jugador cancela sobre un objetivo `default: 2`, y de los rechazos de autorización; mundo limpio y Foundry detenido.

- [x] **Step 1: Desplegar y arrancar Foundry**

Copiar `modules/sw25-taka` a `FoundryPortable\Data\systems\sw25-taka` excluyendo `.git` (robocopy). Detener instancias previas, borrar `Config\options.json.lock` si existe, lanzar con `--remote-debugging-port=9222 --world=kkk`, esperar ~28 s y verificar `http://127.0.0.1:30000/game` → 200.

- [x] **Step 2: Preparar fixtures con el GM**

Con el GM (`dBDK7iDAnnE1Vco4`) crear un actor temporal `E5-1 Observer Target` con `ownership: { default: 2, GM: 3 }`, token vinculado en `Combat A`, y tres efectos con `applySw25Effect` (SV 5): `minutes` elegible, `permanent` no elegible y `gmOnly` elegible. Verificar en el mundo que los efectos existen y que la jugadora no posee el actor.

- [x] **Step 3: Ejecutar Wordbreak como jugadora**

Abrir una pestaña en `http://127.0.0.1:30000/join`, entrar como `cnewN5YSKePGATlk`, targetear el token y ejecutar `activateWordbreak` con diálogos inyectados (SV 6). Comprobar:

- ack `cancelled`, efecto `minutes` borrado, `permanent` y `gmOnly` intactos;
- tarjeta de chat sin “Removal failed”.

- [x] **Step 4: Verificar rechazos**

Con la misma clienta, peticiones manipuladas:

- `gmOnly` declarado → `not-eligible`;
- `attemptSuccessValue: -1` → `invalid-request`;
- `mechanism: "hex"` → `invalid-mechanism`;
- objetivo cambiado a `default: 0` → `target-not-visible`.

Ninguna debe borrar efectos.

- [x] **Step 5: Regresión de las rutas existentes**

GM local: cancelar un efecto con diálogos (debe seguir funcionando). Jugadora sobre Nion (poseído): cancelar un efecto propio (debe seguir funcionando).

- [x] **Step 6: Limpiar y detener**

Borrar efectos con `removeSw25Effect`, tarjetas de chat de la sesión, actor y token temporales. Verificar: Nion sin `sw25Effect`, Lola con sus 8 efectos nativos, los 3 “Concealed Main Section” intactos, `game.combats` vacío, `chatCount` en el baseline. Cerrar la pestaña de la jugadora. Detener Foundry y verificar que el puerto 30000 no responde.

- [x] **Step 7: Escribir el informe y actualizar el registro**

Crear `reports/sw25-taka/2026-12-06-e5-1-wordbreak-cancellation-relay.md` con: contrato implementado, evidencia por caso, resultado de `npm run check`, limpieza y estado final. En el registro, cerrar E5-1 y enlazar el informe y la evidencia.

---

## Self-review

- **Cobertura de la spec:** §3 (contrato) → Task 2; §4 (autorización) → Task 2; §5 (servicio) → Task 1; §6 (wordbreak) → Task 3; §7 (relay) → Task 2; §8 (pruebas) → Tasks 1–3; §9 (vivo) → Task 5; §10 (fuera de alcance) → Global Constraints.
- **Consistencia de nombres:** `cancelSw25Effect`, `effectInstantX`, `authorizeCancellationRequest`, `CANCELLATION_OPERATION`, `RELAY_OPERATIONS` se usan igual en todas las tareas.
- **Precedencia del SV:** Task 1 calcula `recorded = effectRecordedSuccessValue(effect.system)` y solo pasa `recoveredSuccessValue` como `effectSuccessValue` cuando `recorded === null`; el test `persisted10` lo demuestra. Ni Task 2 ni Task 3 vuelven a decidir la precedencia.
- **`automaticSuccess`:** Task 1 lo exige booleano en el servicio, Task 2 replica la exigencia en `authorizeCancellationRequest` (ausencia incluida), Task 3 siempre lo envía booleano. Los tests cubren ausencia y string en ambos niveles.
- **Review Focus:** cada caso tiene test en la tarea que posee el código — `gmOnly` → Task 1 (`not-eligible`) y Task 2 (rechazo por relay); SV ausente y precedencia persistido/recuperado → Task 1; `/Space` en token no vinculado y borrado parcial (`removedCount: 1`, `failedCount: 1`, código real) → Task 1; `caster-not-found`, SV inválido, mecanismo desconocido y `automaticSuccess` inválido/ausente → Task 1 (servicio) y Task 2 (relay).
