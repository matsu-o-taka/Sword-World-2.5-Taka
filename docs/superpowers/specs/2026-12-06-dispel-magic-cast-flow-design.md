# Dispel Magic — flujo de cast con desvío a cancelación — 2026-12-06

Estado: APROBADO e IMPLEMENTADO el 2026-12-07 (plan
`docs/superpowers/plans/2026-12-07-dispel-wordbreak-cast-flow.md`, Tasks 1-4:
relé `cancel` + recuperación GM-side + always-cast para Dispel y Wordbreak).
Validación CDP en vivo (Task 5) pendiente — registrada como **E8** en
`reports/sw25-taka/2026-12-01-pending-live-validations-registry.md`.
Precede a la Fase 8 del plan de mecánicas (M13); no la reabre.

## Intención y por qué

Dispel Magic (identificado por su `system.sourceUrl` y nombre canónico; el
código `isDispelMagicSpell` no depende de ningún UUID de compendio) es un conjuro cuyo
*efecto* es una cancelación forzada. Hoy el motor de cancelación soporta
`mechanism: "dispel"` de extremo a extremo (elegibilidad CR I p. 220, comparación
pp. 166-167, servicio `cancelSw25Effect`, relay `cancel`), pero no existe el
flujo de producción: el jugador no puede lanzar Dispel Magic desde su ficha.
Este diseño lo cablea **sin crear ningún botón ni función huérfana**: es un
cast normal cuyo componente de resolución desvía a la cancelación.

## Reglas verificadas (PyMuPDF, página impresa = página PDF)

- **CR I p. 220** [Dispel Magic]: Coste **MP3**; Target **1 Spell**; Range/Area
  2(30m)/Target; Duration **Instant**; Resistance **Neg**. Efecto: «Removes one
  effect of magic other than the curse type, requiring a comparison of the
  target spell success value with the Spellcasting checks for this spell.»
- **CR I pp. 166-167** (Forced Removal / Compare Success Values): el disipador
  es el lado Activo; el efecto se cancela si su SV **excede** el SV almacenado
  del hechizo objetivo o con éxito automático (doble 6 → regla +5, p. 91). El
  SV del lado Pasivo es el SV con el que fue lanzado; si no está grabado, se
  **vuelve a tirar** (↔ `recoveredSuccessValue`/`missing-success-value` ya
  codificados). Con Target "Spell": **solo un efecto**, **declarado por
  adelantado** (antes de la tirada). `/Space` = un efecto único para toda el
  área; `/All` y `/Z` individuales.
- Curse excluido (CR I p. 174); sin restricción de duración — `permanent`
  elegible (a diferencia de Wordbreak). El `Resistance: Neg` de la entrada no
  añade condición de elegibilidad: la comparación de SV **es** la resolución
  (corrección T6.1 ya codificada: la resistencia es procedencia, nunca criterio
  de cancelación).

## Objetivos

1. El jugador (o el GM) lanza Dispel Magic con el **botón de cast estándar** de
   la fila del hechizo: coste MP3, check de magia de la clase que tenga el
   conjuro — idéntico a cualquier conjuro.
2. En la resolución, un manejador registrado bajo el nombre canónico
   `dispel magic` (patrón `INSTANT_X_IMMEDIATE_HANDLERS` de `spell-cast.mjs`)
   desvía: diálogo de declaración sobre los **efectos elegibles del objetivo**
   (mágicos, no-Curse, cualquier duración; `/Space` como grupo, `/All`//`Z`
   individuales), declaración **antes** de la tirada.
3. El SV ya tirado del cast se convierte en `attemptSuccessValue`; persistencia
   por el relay `cancel` (`mechanism: "dispel"`, `casterUuid`,
   `automaticSuccess`) — el GM revalida y escribe (E5-1). El ack decide el
   resultado final de la tarjeta de chat (`cancelled`/`resisted`).
4. Sin persistencia no hay efecto residual: Dispel nunca crea `sw25Effect`.

## No objetivos

- No implementa M13 completo (borrado por tipo tipo Cure Poison, ni
  resistencia contestada por SV 15 etc.) — Fase 8.
- No toca Wordbreak, stacking, compendios ni Ancient Blue.
- No cambia el contrato del relay ni del servicio de cancelación.

## Enfoques considerados

- **A (elegido): manejador dentro del flujo de cast.** Mismo botón, mismo MP,
  mismo check; el desvío ocurre en la resolución. Coincide con el patrón
  existente (Healing Water, Chilling Breath, Immortal Image) y con las reglas
  (el conjuro se castea; su *efecto* es la cancelación).
- **B (descartado): función de entrada independiente estilo
  `activateWordbreak` con botón propio.** Rechazado por el usuario: Dispel es
  un conjuro y debe castearse con el botón de cast. Además duplicaría la
  gestión de MP/clase que el pipeline ya resuelve.
- **C (descartado): reutilizar el pipeline genérico de aplicación.** El
  pipeline termina en "crear `sw25Effect` con stacking"; Dispel compara contra
  el SV almacenado de un efecto existente y no crea nada.

## Decisiones de diseño (hechas, corregibles)

- Registro por **nombre canónico** `"dispel magic"` en un mapa de resolución
  especial (hermano de `INSTANT_X_IMMEDIATE_HANDLERS` o integrado en él si la
  forma del hook coincide; el plan lo decide leyendo el punto exacto de
  resolución en `spell-cast.mjs`).
- **Lanzable sin objetivo — regla general del sistema (decisión del usuario,
  2026-12-07):** sin objetivo el cast se resuelve normal: se lanza, se descuenta
  el coste (MP3) y la tarjeta de chat **no informa de éxito ni fallo** — muestra
  el lanzamiento y la tirada (SV), sin veredicto ni mención de cancelación. Sin
  diálogo de declaración ni petición de `cancel`; nada se crea ni se cancela; el
  GM gestiona los resultados. **Principio aplicable a todo conjuro y efecto:**
  siempre se deja lanzar y se descuenta el maná o coste — no forzamos a un
  grupo a jugar de la forma más estricta. Wordbreak se alinea en esta misma
  tarea (hoy exige token y devuelve `no-target` sin tirar). La auditoría del
  flujo genérico de cast para los demás conjuros queda como tarea propia
  posterior (se añadirá al plan de mecánicas).
- Con objetivo: diálogo de declaración **antes** de la tirada (p. 167) sobre los
  efectos elegibles del objetivo; `declareEffect`/`rollCheck` inyectables para
  tests headless deterministas; el jugador real ve los DialogV2 estándar.
- **La comparación y el borrado van por el relay `cancel` (E5-1), nunca en el
  cliente del lanzador.** Estado verificado (recon 2026-12-07): el flujo de cast
  de Dispel YA existe (T6.1/T6.2 — declaración antes del coste en
  `castSpellAsMajor` 1974-1984 y en prep 2121+), pero su resolución
  (`resolveDispelCancellation`, spell-cast.mjs:880) compara el SV en el cliente
  del lanzador y pide la operación `remove` directa — para un jugador eso es
  un borrado sin revalidación del GM (el hueco exacto que cerró E5-1 para
  Wordbreak). Esta tarea reescribe esa resolución: el SV ya tirado viaja en la
  petición `cancel` (`mechanism: "dispel"`, `casterUuid`, `automaticSuccess`,
  SIN `recoveredSuccessValue`), el GM revalida elegibilidad + comparación en
  `cancelSw25Effect` y el ack (`cancelled`/`resisted`/`missing-success-value`/
  `not-eligible`) decide la línea de la tarjeta. El GM que castea ejecuta el
  relay localmente (mismo contrato). Las líneas de contexto de la tarjeta
  (efectos no elegibles, propietarios vacíos, no declarados) se calculan con la
  vista de candidatos del lanzador; el veredicto del efecto declarado viene del
  ack. El agrupado `/Space` ya vive GM-side en `cancelSw25Effect`.
- **Recuperación del SV pedida al GM, nunca al jugador (decisión del usuario,
  2026-12-06/07):** el SV grabado es la vía normal y automática — todo efecto
  creado por el sistema lo lleva (el 0 legítimo de acción menor/preparación,
  fuente `none`, se respeta como 0). CR I p. 167 («it must be re-rolled») es
  regla de mesa: re-tirar exige conocer el Poder Mágico y la clase originarios,
  y el único que puede determinarlo legítimamente es el GM. Flujo: el jugador
  envía `cancel` con `attemptSuccessValue` + `automaticSuccess` y SIN
  `recoveredSuccessValue` (el campo deja de existir en el payload, el sanitize
  del relay y la validación de autorización — nadie propone su propio SV); en
  `cancelSw25Effect`, cuando el efecto no tiene SV grabado, **al GM le aparece
  el diálogo de determinación** (DialogV2 en su cliente, inyectable en tests;
  texto neutral, sin la frase "nothing is assumed to be 0" — decisión del
  usuario). Valor válido → la comparación continúa; diálogo cancelado, vacío o
  inválido → ack `missing-success-value` y la tarjeta informa que no se eliminó
  nada (el MP ya está gastado: la tirada ocurrió). Este diálogo GM-side,
  compartido por dispel y Wordbreak, sustituye a los dos diálogos de jugador
  (`defaultRecoverCancellationSuccessValue` en spell-cast.mjs y
  `defaultRecoverSuccessValue` en wordbreak.mjs, que se eliminan).
- **Wordbreak se alinea en esta misma tarea (decisión del usuario, 2026-12-07):**
  (1) misma recuperación GM-side — se elimina su diálogo de jugador y el
  transporte de `recoveredSuccessValue`; (2) **lanzable sin objetivo**: hoy
  `activateWordbreak` devuelve `no-target` sin tirar; pasa a tirar el check y
  publicar la tarjeta (Poder Mágico + SV) SIN líneas de veredicto, sin
  declaración ni petición de cancel — el GM gestiona. Wordbreak no cuesta MP
  (dote; verificado: ni feat-actions.mjs ni wordbreak.mjs deducen MP), así que
  no hay coste que descontar; el principio se cumple igual.
- `automaticSuccess` se deriva de la tirada real (doble 6 natural → true), nunca
  la decide la UI.
- El fallo de la comparación (`resisted`) **no** devuelve el MP (regla normal de
  cast).

## Qué queda para el plan (builder)

- Punto exacto del hook en `spell-cast.mjs` (lectura del código; mantener
  intactos los caminos de los demás conjuros).
- Cómo fluye el objetivo del cast hasta el diálogo de declaración y qué pasa si
  el objetivo resuelto no tiene efectos elegibles (`no-eligible-effect`, sin
  gasto de MP si ocurre antes de la tirada; tras la tirada, MP gastado).
- Suites TDD: headless primero (RED→GREEN), luego `npm run check`, y smoke en
  vivo con dos clientes en mundo `kkk` (jugadora castea Dispel sobre un
  objetivo `default: 2`; rechazos manipulados; GM directo de regresión).
- Cita de fuentes obligatoria en cada regla implementada.
