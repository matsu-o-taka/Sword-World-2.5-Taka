# Diseño: atribución de efectos activos en las tarjetas de chat (2026-11-27)

Estado: **aprobado en conversación** — el partner eligió la opción A
("una única fila de efectos con atribución por nombre") sobre B (fila por
efecto) y C (insignia solo en el resumen). Las llamadas del builder están
marcadas como tales.

## Intención y por qué

Hoy una tirada afectada por un `sw25Effect` activo muestra o bien una fila
agregada sin atribución (`Effects: -4`, ¿por qué −4?) o bien pliega el
efecto en silencio dentro de otro concepto ("Additional damage",
"Magic Power"). El jugador no puede comprobar el resultado final sin dudar.

Objetivo: el resultado final de una tirada debe ser **transparente** (se ve
qué efecto contribuyó y cuánto) sin **abrumar** (una sola fila compacta en
el detalle plegable; nada cuando no hay efectos; nada repetido).

## Estado actual (revisado el 2026-11-27)

| Tarjeta | Comportamiento actual |
|---|---|
| Ataque (`attackCardHtml`, `module/combat/attack-resolution.mjs`) | Detalle plegable con filas `Etiqueta: ±N` + fila bloqueada `Effects: ±N` agregada; línea `Origin:` que repite la fórmula del resumen |
| Lanzamiento (`spellCheckBlock`, `module/rules/spell-cast.mjs`) | Igual dentro del detalle de Magic Power |
| Tirada de habilidad (`actor-sheet.mjs` `roll-skill`) | El diálogo muestra la fila bloqueada; la tarjeta de chat no tiene desglose |
| Daño de arma (`weapon-roll.mjs:52-53`) | Ledger `combat.additionalDamage` sumado en silencio a "Additional damage" |
| Daño de hechizo (`spell-damage.mjs:156-160`) | Ledger `combat.magicPower` sumado en silencio a "Magic Power" |
| Aplicación de daño (`damage-application.mjs:158`) | Ya atribuye: "Vulnerability: +4 (etiqueta — efecto)" (patrón a seguir) |
| Diálogo de modificadores (`roll-modifiers-dialog.mjs/.hbs`) | Fila bloqueada con etiqueta "Effects" y valor, sin fuentes |
| Filas `Effects: 0` | Se imprimen aunque no haya efectos activos (ruido) |

## Objetivos / no-objetivos

Objetivos:
1. La fila bloqueada "Effects" de cualquier tarjeta/diálogo nombra sus
   fuentes: `Effects: -4 (Freeze)`; varios: `Effects: -2 (Freeze -4, Bless +2)`.
   Refinamiento acordado durante la implementación: con UNA sola fuente el
   sufijo es solo el nombre (`(Freeze)`) — su valor ya es el de la fila y
   repetirlo sería redundante; con varias, nombre + valor firmado.
2. La fila se omite de las tarjetas cuando no hay efectos activos (valor 0
   sin fuentes). La matemática no cambia (las filas bloqueadas a 0 ya no
   afectan el total).
3. Las tarjetas de daño separan la parte del efecto de la base y la atribuyen.
4. La tirada de habilidad gana el mismo desglose plegable que el ataque.

No-objetivos (anti-objetivos):
- No una fila por efecto (opción B: pared de filas con varios efectos).
- No insignia nueva en el resumen (opción C: duplica información).
- No tocar botones `roll-check` planos ni el reto de evasión: muestran en la
  fórmula el total efectivo que ya muestra la ficha — coherente, sin duda.
- No cambiar datos, catálogo EFFECT_TARGETS, ni el ledger (DEC-28 intacto).
- Sin commits/push/deploy sin autorización.

## Diseño

### 1. Fuente de atribución (capa de datos)

`module/effects/effective-values.mjs`:

- Extraer la sémantica de un `change` en una función compartida
  `resolveSw25ChangeAmount(change)` → `{ ok: true, amount }` o
  `{ ok: false, diagnostic }`, usada tanto por `applySw25EffectChange`
  (ledger) como por la atribución — misma semántica add/subtract, valores
  finitos, claves desconocidas/reservadas nunca aplican.
- Nueva exportación `sw25ActiveEffectSources(actor, keys = [])` →
  `Array<{ effectId, name, value }>`: recorre los `sw25Effect` **activos**
  del actor (no deshabilitados; otros subtipos ignorados) y suma, **por
  efecto**, los `changes` cuya clave del catálogo cae en alguna de las
  claves pedidas (resueltas vía `resolveSw25EffectTargetKey` → ruta
  `ledger`). Efectos con contribución neta 0 para esas claves quedan fuera.
  Actors stub sin `effects` → `[]`.

### 2. Fila bloqueada con fuentes

`module/rules/roll-modifiers.mjs`:

- `effectModifierParts(actor, keys)` devuelve la fila bloqueada con
  `sources: sw25ActiveEffectSources(actor, keys)` (array vacío si no hay).
- `normalizeModifier` conserva `sources` (passthrough).
- Nueva exportación `formatSw25EffectSources(sources, cap = 3)` →
  `"Freeze -4, Bless +2"` (valores con `signedValue`); si hay más de `cap`,
  `"Freeze -4, Bless +2, +1 más"`. (Llamada del builder: cap 3.)
- Nueva exportación `modifierBreakdownRowHtml(part, { esc })` →
  `<li>Effects: -4 (Freeze)</li>` para filas con `sources`; el resto igual
  que hoy (`<li>Etiqueta: ±N</li>`).

### 3. Tarjetas que consumen la fila

- `attackCardHtml` (ambas listas de detalle y la variante sin defensor):
  usa `modifierBreakdownRowHtml`; omite filas bloqueadas con valor 0 y sin
  fuentes.
- `spellCheckBlock` (`spell-cast.mjs`): igual en su detalle.
- Diálogo de modificadores: la fila bloqueada muestra las fuentes como
  sufijo (`<span class="sw25-modifier-sources">`), y `_enabledParts`
  propaga `sources` para que la tarjeta las reciba tras el diálogo.
- Tarjeta de tirada de habilidad (`actor-sheet.mjs` `roll-skill`): añade el
  bloque plegable (mismo mecanismo `data-target` que `sw25.mjs` alterna)
  con las filas del desglose, incluida `Effects` atribuida.

### 4. Tarjetas de daño (atribución de lo plegado en silencio)

- `weapon-roll.mjs`: "Additional damage" pasa a mostrar solo la base de
  ficha; la parte del ledger aparece como fila `Effects: ±N (fuentes)` con
  claves `["combat.additionalDamage"]`. "Extra Damage" y "Final damage"
  siguen siendo la suma (no se cuenta dos veces: las filas son componentes).
- `spell-damage.mjs`: "Magic Power" pasa a la base (nivel de clase + bono
  de Inteligencia); el ledger `combat.magicPower` aparece como fila
  `Effects: ±N (fuentes)`.

### 5. Estilo

`styles/`: `.sw25-modifier-sources` (diálogo) y posible ajuste menor de
`.sw25-roll-breakdown` — sin cambios de layout salvo el sufijo en la fila.

## Restricciones

- Foundry v14; API existente; sin dependencias nuevas.
- Sin cambios de datos persistentes ni del catálogo; ledger intacto.
- TDD: tests en `scripts/` antes de la implementación (RED→GREEN), sweep
  completo `scripts/*.test.mjs` EXIT=0 + `npm run check` EXIT=0 al final.
- Sin commits sin autorización.

## Archivos

- `module/effects/effective-values.mjs` (helper + refactor compartido)
- `module/rules/roll-modifiers.mjs` (sources en la fila, normalize, format, row html)
- `module/combat/attack-resolution.mjs` (`attackCardHtml`)
- `module/rules/spell-cast.mjs` (`spellCheckBlock`)
- `module/rules/weapon-roll.mjs`, `module/rules/spell-damage.mjs` (daño)
- `module/actor/actor-sheet.mjs` (tirada de habilidad)
- `module/apps/roll-modifiers-dialog.mjs` + `templates/apps/roll-modifiers-dialog.hbs`
- `styles/*.css` (sufijo de fuentes)
- Tests: `scripts/effective-values` (nuevo o existente), `roll-modifiers.test.mjs`,
  `attack-resolution.test.mjs`, `spell-cast.test.mjs`, `weapon-damage.test.mjs`,
  `effects-targets.test.mjs`, `ui-integration.test.mjs`

## Verificación

- Unit: helper de atribución (un efecto, varios, net-zero, deshabilitado,
  claves desconocidas, stub sin effects); fila con sources; formato con cap;
  HTML de tarjeta con `(Freeze)`; omisión de fila 0; daño con fila separada.
- Sweep completo + `npm run check`.
- Opcional: captura CDP en vivo (mundo `kkk`) de una tarjeta de ataque con
  Freeze activo mostrando `Effects: -4 (Freeze)`.
