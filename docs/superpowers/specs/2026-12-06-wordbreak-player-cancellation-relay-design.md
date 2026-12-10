# Wordbreak de jugador contra objetivos no poseídos — operación de cancelación verificada por el GM

Fecha: 2026-12-06
Estado: implementada (2026-12-06)

## 1. Problema

D1 (E3-R) exige que el emisor del relay tenga permiso **OWNER** sobre el actor
objetivo de toda operación (`effect-relay.mjs`, `requesterOwnsEffectActor`).
Wordbreak se lanza por regla contra **otro** actor — normalmente un enemigo no
poseído por el jugador — para cancelar uno de sus efectos. El resultado
observado en E5 (hallazgo E5-1):

- La comparación de SV es correcta.
- La petición `remove` se rechaza con `not-owner`.
- La tarjeta informa “authoritative effect removal did not complete”.
- El efecto permanece en el actor objetivo.

El flujo GM y el flujo de jugador sobre actores poseídos funcionan; solo falla
el caso normal de jugador contra enemigo.

## 2. Decisión

**Opción A aprobada por el usuario:** una operación de relay dedicada
`"cancel"` que el GM revalida y ejecuta con su autoridad. El jugador envía el
objetivo, el efecto declarado, el SV obtenido y el SV original recuperado (si
procedía). El GM **no confía** en la elegibilidad declarada: la recalcula desde
el efecto persistido, repite la comparación estricta y solo entonces borra.

Modelo de confianza: el mismo que el relay de daño existente. Foundry no tiene
dados verificables por servidor; un cliente puede declarar un total falso. Lo
que esta operación impide es el borrado arbitrario de efectos **fuera** del
flujo de cancelación: solo actúa sobre un efecto `sw25Effect` elegible cuyo SV
persistido sea superado (o éxito automático), y solo para un emisor que
controla un personaje con la hazaña/conjuro correspondiente y que puede ver al
objetivo.

Alternativas descartadas:

- **B. El GM tira el chequeo.** Máxima resistencia a totales falseados, pero
  cambia quién tira la hazaña del personaje. No se adopta.
- **C. Confirmación modal del GM por cada Wordbreak.** Añade fricción sin
  mejorar la verificación del dado. No se adopta.
- **Excepción de ownership para `remove`.** Reabre el bypass que D1 cerró
  (borrar cualquier efecto ajeno sin pasar por Wordbreak). Descartada.

## 3. Contrato del relay

Nueva operación `"cancel"`, solo en el relay (no en
`SW25_EFFECT_OPERATIONS` del servicio: la cancelación es una orquestación de
reglas + escritura, no un CRUD de documento).

Campos transportados (whitelist):

| Campo | Tipo | Uso |
|---|---|---|
| `actorUuid` | string | Actor objetivo (obligatorio). |
| `effectId` | string | Efecto declarado sobre ese actor. |
| `casterUuid` | string | Personaje que ejecuta Wordbreak (autorización). |
| `mechanism` | `"wordbreak"` \| `"dispel"` | Mecanismo de cancelación. |
| `attemptSuccessValue` | entero ≥ 0 | SV del chequeo declarado por el jugador. |
| `automaticSuccess` | boolean | Doble 6 natural (cancela sin comparar). |
| `recoveredSuccessValue` | entero ≥ 0 \| ausente | SV original re-determinado (solo si el efecto no lo tiene registrado). |

Respuesta (ack):

| `code` | `ok` | Significado |
|---|---|---|
| `cancelled` | true | Comparación superada y efecto(s) borrado(s). |
| `resisted` | true | Comparación no superada; nada se borró. |
| `not-eligible` | false | El efecto ya no es elegible (estado cambiado). |
| `missing-success-value` | false | SV no registrado y no se aportó uno válido. |
| `<código de la primera escritura fallida>` | false | La comparación se superó pero alguna escritura falló (`no-effect`, `write-failed`, …). |

El ack transporta además `reason` (texto derivado en el GM, p. ej.
“SV 12 does not exceed the effect's SV 10”), `removedCount`, `failedCount` y
`effectSuccessValue`. El cliente usa esos valores como resultado autoritativo.

Códigos de autorización nuevos (rechazo del GM, sin escritura):

- `invalid-mechanism`
- `caster-not-found`
- `not-owner` (el emisor no posee al lanzador)
- `missing-mechanism-item` (el lanzador no tiene la hazaña/conjuro)
- `target-not-visible` (el emisor no tiene al menos OBSERVER sobre el objetivo)

## 4. Autorización en el GM

Se aplica **solo** a `"cancel"`; el resto de operaciones conserva D1 sin
cambios. El handler del relay, antes de ejecutar:

1. `mechanism` ∈ `SW25_CANCELLATION_MECHANISMS`.
2. `attemptSuccessValue` entero ≥ 0; `automaticSuccess` booleano;
   `recoveredSuccessValue`, si existe, entero ≥ 0.
3. Resolver `casterUuid` al Actor base y exigir `OWNER` al emisor del socket
   (`testUserPermission(sender, "OWNER")`).
4. Exigir que el lanzador tenga el ítem del mecanismo:
   - `wordbreak` → `isWordbreakFeat(item)`
   - `dispel` → `isDispelMagicSpell(item)`
5. Exigir visibilidad del objetivo: `testUserPermission(sender, "OBSERVER")`.

El GM fuerza `includeGmOnly: false` en peticiones de socket: un efecto
`gmOnly` nunca es cancelable por un jugador. En la ruta local del GM se usa
`includeGmOnly: true` (comportamiento actual de la ficha).

## 5. Servicio de cancelación

Nuevo módulo `module/effects/effect-cancellation-service.mjs`:

```
cancelSw25Effect(actor, payload, { notify = false, includeGmOnly = false })
```

No importa el relay (sin ciclos). Reutiliza:

- `collectCancellationCandidates` / `effectCancellationEligibility`
- `effectRecordedSuccessValue`, `resolveCancellationAttempt`
- `collectCancellationRemovalGroup`, `isSharedSpaceEffect`
- `removeSw25Effect` (única ruta de escritura, guard DEC-36)
- `effectInstantX` (nuevo, extraído de `wordbreak.mjs`) para el caso Instant/X
- `resolveSw25BaseActor` / `sw25ActorFromToken` para enumerar representaciones
  de `/Space`

Pasos:

1. `game.user.isGM === true` (defensa en profundidad); buscar el efecto
   `sw25Effect` por id.
2. Recalcular elegibilidad con el mecanismo y `instantX` derivado del origen.
3. Resolver el SV pasivo: registrado > `recoveredSuccessValue` > error
   `missing-success-value` (nunca 0 implícito).
4. `resolveCancellationAttempt` → si no cancela, `{ ok: true, code: "resisted",
   reason }` sin escribir.
5. Si cancela: construir el grupo (`/Space` agrupa por `castId`; `/All` y `/Z`
   solo el declarado) y borrar cada miembro con `removeSw25Effect`.
6. Devolver `cancelled` con conteos, o el código de la primera escritura
   fallida con `removedCount`/`failedCount` (nunca un éxito parcial silencioso).

## 6. Cambios en `activateWordbreak`

Se conserva todo el flujo actual (objetivo, candidatos, declaración, tirada,
revalidación de selección, recuperación de SV, comparación local para decidir
si merece la pena escribir).

Solo cambia el tramo de persistencia: en lugar de calcular el grupo y llamar a
`remove` por miembro, se envía **una** petición:

```
effectOperation("cancel", {
  actorUuid: freshTarget.uuid,
  effectId: chosen.effect.id,
  casterUuid: actor.uuid,
  mechanism: "wordbreak",
  attemptSuccessValue: successValue,
  automaticSuccess,
  recoveredSuccessValue: recovered
})
```

Mapeo del ack:

- `cancelled` → `cancelled: true`; texto de éxito y, si hubo fallos, el
  conteo devuelto.
- `resisted` → `resisted: true` con el `reason` autoritativo del GM.
- error → texto actual “The cancellation check succeeded, but authoritative
  effect removal did not complete.”

La comparación local sigue evitando una ida y vuelta cuando el resultado es
“resisted”. Si el GM discrepa (estado cambiado), su resultado prevalece.

Se eliminan de `wordbreak.mjs` `cancellationRemovalOwners` y `removeMembers`
(el grupo se calcula en el GM). `cancellationRemovalOwners` se traslada al
servicio.

## 7. Relay

- `OPERATION_FIELDS`: nueva entrada `"cancel"` con los siete campos.
- Lista de operaciones aceptadas: `SW25_EFFECT_OPERATIONS` + `"cancel"`; el
  resto de la validación no cambia.
- `processEffectRequest`: para `"cancel"` se sustituye la comprobación de
  ownership del **objetivo** por la autorización de §4.
- `executeEffectOperationLocally`: rama `"cancel"` → `cancelSw25Effect`.
- `normalizeAck`/ack: aceptar `cancelled` y `resisted` como `ok`, y propagar
  `reason`, `removedCount`, `failedCount`, `effectSuccessValue`.
- El header del módulo documenta la excepción de autorización y su alcance.

## 8. Pruebas

Nuevo `scripts/effect-cancellation-service.test.mjs`:

- Revalidación de elegibilidad: curse, permanente, `rounds` de 1, `gmOnly`
  (excluido salvo `includeGmOnly`).
- Comparación estricta, empate, éxito automático.
- SV registrado vs recuperado vs ausente (`missing-success-value`).
- `/Space` agrupa por `castId` en varios actores; `/All` y `/Z` no.
- Fallo de borrado → `removal-failed`; sin GM → `not-gm`.

Actualizar `scripts/wordbreak.test.mjs`:

- El mock de `effectOperation` implementa el contrato `cancel`; se afirma el
  payload (mecanismo, SV, éxito automático, SV recuperado).
- El caso `/Space` afirma una sola petición sobre el efecto declarado; la
  agrupación se cubre en el test del servicio.

Actualizar `scripts/wordbreak-effect-service.test.mjs`:

- El actor objetivo pasa a `default: 2` + `OWNER` del GM (el caso E5-1 real).
- El lanzador pertenece al jugador y tiene un ítem Wordbreak.
- Caso positivo: el jugador cancela un efecto sobre un objetivo no poseído.
- Negativos: objetivo no visible, lanzador sin la hazaña, lanzador no poseído,
  `gmOnly` no cancelable por jugador.
- La ruta GM local sigue usando el servicio directamente.

`npm run check` al final.

## 9. Validación en vivo (tras implementar)

Repetir E5 con dos clientes:

1. Jugadora `cnewN5YSKePGATlk` contra un objetivo `default: 2` con efecto
   elegible → debe borrarse y la tarjeta decir “cancelled”.
2. Objetivo oculto (`default: 0`) → rechazo `target-not-visible`.
3. Lanzador sin la hazaña → `missing-mechanism-item`.
4. Efecto `gmOnly` → no ofrecido al jugador; petición manual rechazada.
5. Regresión: GM local y jugador sobre actor poseído siguen funcionando.

## 10. Fuera de alcance

- Verificación criptográfica o del dado (imposible en Foundry).
- Nuevos flujos de Dispel Magic (el relay acepta el mecanismo; no hay UI).
- Cambios de stacking, hechizos, compendios o Ancient Blue.
- Cambios en `remove`/`apply`/`toggle`/`refresh`/`set-duration`.
