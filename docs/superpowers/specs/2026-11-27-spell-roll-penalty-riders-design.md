# Spec - Spell roll-penalty riders beyond Freeze (2026-11-27)

> **Nota de corrección (2026-12-19):** documento histórico de la implementación aprobada. Las referencias al compendio de un paquete externo describen la procedencia del corpus auditado, no un requisito de runtime ni de tests: la fuente de contenido es el corpus de hechizos auditado del proyecto o cualquier compendio local de hechizos compatible descubierto en tiempo de ejecución (o un fixture embebido local); `sw25-taka` no incluye packs ni depende de ningún paquete de contenido.

Extiende el mecanismo T5.7 (`SPELL_EFFECT_CHANGES` en `module/rules/spell-cast.mjs`,
implementado con Freeze) al resto de conjuros del corpus de hechizos auditado
del proyecto cuya parte persistente aplica **penalizaciones a tiradas/pruebas**. Cada rider viaja
como `changes` reales sobre el MISMO `sw25Effect` que el lanzamiento ya crea (mismo
`castId`, misma duración; Dispel/Wordbreak lo quitan todo junto) y se transparenta en
las tarjetas de chat gracias al trabajo de atribución (`Effects: -4 (Freeze)`).

## Fuente de verdad del catálogo

Barrido histórico en vivo del pack local de pruebas/compatible en el mundo `kkk` (CDP, GM), sin requisito de paquete externo:
**656 hechizos, 61 Instant/X, 50 con texto de penalización fuera de Instant/X**.
La ruta de efecto persistente (`applyInstantXPersistentEffect`) hoy solo corre para
Instant/X (`isInstantXSpell`); los demás no crean ningún `sw25Effect`.

## Decisiones de alcance aprobadas por el usuario (2026-11-27)

1. **Conjunto base**: los 8 riders puros Instant/X + Shock Bomb (9), más Freeze (ya
   existe). Berserk entra también con sus bonos. Petrovenom entra con **elección al
   lanzar**. Los conjuros temporizados sin `Instant/` amplían la ruta de efectos.
2. **"Todas las action checks"** → unión generada de claves action-check
   (CR I p. 114: Action Check = toda Skill Check excepto Muerte/Fortaleza/Voluntad),
   NO `skill.all`.
3. **Petrovenom** (y Paralyze): el registro admite alternativas y el flujo de
   lanzamiento pregunta cuál aplicar (una vez por lanzamiento).
4. **Berserk**: se registran también los bonos +3; el +6 de daño físico y
   "no lanzar otros conjuros" quedan manuales (no expresables en `changes`).
5. **Ruta ampliada pero ligada al registro**: un hechizo temporizado sin `Instant/`
   crea su componente persistente SOLO si tiene `changes`/choices registrados. Los
   buffs temporizados sin registro siguen sin crear marcador (sin cambio de
   comportamiento masivo no revisado).

## A. Registro de riders (`module/rules/spell-cast.mjs`)

`SPELL_EFFECT_CHANGES` admite dos formas de valor:

- `Array<change>` — caso actual (`freeze`).
- `{ choices: Array<Array<change>> }` — alternativas excluyentes; el lanzamiento
  elige una (Petrovenom, Paralyze).

Nuevos helpers/exportaciones:

- `actionCheckChanges(value)` — genera `changes` para `combat.accuracy`,
  `combat.evasion`, `combat.initiative`, `combat.magicPower` y `skill.<key>` de
  **todas** las entradas de `SKILL_DEFINITIONS` (`skill-definitions.mjs` no tiene
  imports → sin ciclo). Por construcción excluye `resistance.*` (Fortaleza/Voluntad)
  y no hay clave de Muerte: exactamente la definición de CR I p. 114.
- `spellEffectChoicesFor(spellName)` — `null` o array de alternativas (copia).
- `registerSw25SpellEffectChanges(spellName, changesOrChoices)` — valida ambas formas.
- `spellEffectChangesFor` sin cambios de contrato (devuelve `[]` si la entrada es de
  choices; las choices se resuelven aparte).

### Entradas (clave canónica = nombre sin marcadores ⏩/△/†/‡; citas verificadas en PDF)

| Conjuro | Fuente | `changes` |
|---|---|---|
| freeze | CR III p. 166 | `[skill.all -4]` (existente) |
| dark mist | CR I p. 225 | `[combat.evasion -2]` |
| cold rain | CR I p. 241 | `[combat.evasion -1]` |
| chilling breath | Monstrous Lore p. 24 | `[combat.accuracy -2, combat.evasion -2]` |
| holy light ii | CR III p. 144 | `[resistance.willpower -2]` |
| holy tree | CR III p. 153 | `[combat.evasion -4]` |
| mind bomb | CR II p. 160 | `[combat.magicPower -4, skill.performance-spirit -4]` |
| noisy disturbance | ML p. 24 | `[combat.magicPower -4, skill.performance-spirit -4]` |
| hallucinogenic spores | ML p. 25 | `actionCheckChanges(-4)` |
| shock bomb | CR I p. 244 | `[ability.agility -12]` |
| berserk | CR II p. 326 | `[combat.accuracy +3, resistance.fortitude +3, resistance.willpower +3, combat.evasion -3]` |
| petrovenom | ML p. 22 | `{ choices: [[ability.dexterity -6], [ability.agility -6]] }` |
| atrophy (△) | Abyss Breaker p. 175 / ML p. 43 | `[combat.initiative -2]` |
| anaconda constrictor | ML p. 21 | `[combat.accuracy -2, combat.evasion -2]` |
| bad halation | Abyss Breaker p. 21 | `[combat.evasion -1, resistance.willpower -1]` |
| bad steam | ML p. 20 | `[combat.accuracy -1, combat.evasion -1]` |
| bind operation | CR II p. 137 | `actionCheckChanges(-2)` |
| binding thorn | CR II p. 152 | `[combat.accuracy -1, combat.evasion -1]` |
| blood mist | ML p. 41 | `[combat.accuracy -2, combat.evasion -2]` |
| daemon's scream | ML p. 42 | `[resistance.fortitude -2, resistance.willpower -2]` |
| desultory | CR III p. 136 | `[combat.magicPower -4]` |
| enticing aroma | Magus Arts p. 116 | `[skill.all -2]` (verificar Sum vs Eff en la implementación) |
| entrapment | CR II p. 165 | `[combat.evasion -2]` |
| fanaticism | CR I p. 226 | `[combat.accuracy +2, combat.evasion -2]` |
| goof adventurer | Magus Arts p. 123 | `[skill.search-intelligence -2, skill.disable-dexterity -2, skill.spot-traps-intelligence -2]` |
| lightning bind | CR III p. 136 | `actionCheckChanges(-2)` |
| mental boost | Abyss Breaker p. 20 | `[resistance.fortitude -2, resistance.willpower +2]` |
| paralyze | CR I p. 221 | `{ choices: [[combat.accuracy -2], [combat.evasion -2]] }` |
| signal bullet (⏩) | Magus Arts p. 127 | `actionCheckChanges(-2)` |
| suppressing gaze | ML p. 26 | `actionCheckChanges(-2)` (acumulación por re-resistencia: manual) |
| surrounding attackers | ML p. 20 | `[combat.evasion -1]` |

### Exclusiones documentadas (bloque de comentario junto al registro)

- **Tablas 2d6 con penalización y duración variables**: †Banish (CR I p. 231),
  ‡Fear (CR II p. 323), Insanity (CR II p. 180) — no expresables en estático.
- **Riders condicionales** (se aplican solo ante cierta condición, no como estado):
  Mitigate Fairy (CR II p. 164, solo hadas), Nap (CR I p. 220, solo si se pide check
  pasivo), ‡Resignation (CR III p. 324, solo contra Barbarous), Spirit Domination
  (CR II p. 328, solo checks contra el lanzador), Hide in Nature (CR II p. 154),
  Imitating Shadow (ML p. 44), Wire Anchor (CR I p. 246, solo si falla el agarre),
  Drive Away (CR II p. 156, acumulativo por respuesta), Nature's Reprisal (ML p. 26,
  solo Undead/Daemon).
- **Banish checks sin definición de skill**: Evil Contract (ML p. 41), Mighty Daemon
  (ML p. 41) — `Banish` no existe en `SKILL_DEFINITIONS`.
- **Riders en texto de hechizos "Instant" puros** (duración persistente solo en el
  texto, no en el campo Duration): Pessimism, Death Cloud, Death Ray, Abyssal Leap,
  Soul Eater, Splinter, Earthquake.
- **Falsos positivos** (quitan penalizaciones o no son de tirada): Retreat, Light,
  Flashlight, Sunlight, Wind Circulation, Seabed Walk, Lightning March,
  Pack Camouflage, Physical Gimmick, Machina Greaves, Savage Discord, Smoke Bomb.

## B. Mapeo clave → destino (por qué)

- Evasión/Precisión → `combat.evasion` / `combat.accuracy` (los flujos ya consultan
  `["skill.all", "combat.*"]`).
- Conjuración (魔力判定) → `combat.magicPower` (flujo de MP de conjuro).
- Interpretación → `skill.performance-spirit` (SKILL_DEFINITIONS).
- Voluntad/Fortaleza → `resistance.willpower` / `resistance.fortitude` (los flujos
  de resistencia ya suman `skill.all` aparte).
- Iniciativa → `combat.initiative`.
- Característica Agilidad/Destreza → `ability.agility` / `ability.dexterity`; los
  valores derivados se recalculan solos (DEC-28). Shock Bomb "no ниже 0" y los
  monstruos de valor fijo (Evasión -2/Iniciativa -2 impresos) quedan a gestión del GM.
- "todas las Skill Checks" → `skill.all` (incluye resistencias/muerte, CR I
  pp. 116-118 — caso Freeze).
- "todas las action checks" → unión generada (CR I p. 114).

## C. Ampliación de la ruta persistente a hechizos temporizados sin Instant/

- `spell-effects.mjs`: nuevo `getPersistentSpellData(spell)` — mismo mapeo que
  `getInstantXSpellData` pero claveado en `durationData.persistent !== null`
  (independiente de `immediate`). `getInstantXSpellData` delega en él (misma firma y
  comportamiento; los tests existentes no cambian). Mismas reglas de ancla D4 y
  fallback out-of-combat (seconds/minutes derivadas; horas/días/permanent/other en
  escala manual DEC-23).
- `spell-cast.mjs`:
  - `hasCastPersistentComponent(spell)` = `isInstantXSpell(spell)` **o**
    (`persistent !== null` **y** hay changes/choices registrados para el nombre
    canónico). Ligado al registro: los buffs temporizados sin registro no crean
    marcador (comportamiento actual preservado).
  - `createCastEffects` (compartido por Major L1794 y ⏩/△ L1891, personajes y
    monstruos): cambia la puerta `if (!isInstantXSpell(spell)) return;` por la nueva;
    los componentes inmediatos siguen siendo solo Instant/X.
  - `applyInstantXPersistentEffect`: acepta ambos casos; usa
    `getPersistentSpellData`; `changes` = alternativa elegida o `spellEffectChangesFor`.
- **Elección al lanzar** (choices): en `createCastEffects`, una vez por lanzamiento y
  solo si hay ≥1 objetivo no resistido, `resolveSpellEffectChoice({ spell, alternatives, chooser? })`.
  El chooser por defecto muestra un `DialogV2` (v14, `foundry.applications.api.DialogV2`;
  consultar `foundry-api-docs/official-v14/classes/foundry.applications.api.DialogV2.html`
  antes de implementar) con un botón por alternativa etiquetado desde
  `resolveSw25EffectTargetKey(key).target.label` + valor (p. ej. "Dexterity -6").
  Devuelve las `changes` elegidas o `null` al cancelar → no se crea el componente
  persistente de ese lanzamiento (aviso en consola). El chooser es inyectable para
  tests: `createCastEffects({ ..., choiceResolver })`.

## D. Pruebas (TDD, rojo→verde)

- Nuevo `scripts/spell-effect-changes-registry.test.mjs`:
  - tabla completa de entradas; cada clave resuelve `known-target` vía
    `resolveSw25EffectTargetKey`; nombres canónicos (⏩/△/†/‡ se pelan);
  - `actionCheckChanges(-4)`: contiene las 4 claves combat y todos los `skill.<key>`
    de SKILL_DEFINITIONS; NO contiene `resistance.*` ni `skill.all`;
  - validación de `registerSw25SpellEffectChanges` (array y `{choices}`; errores
    TypeError; unregister restaura).
- Ampliación de `scripts/spell-cast.test.mjs`:
  - hechizo temporizado sin Instant/ CON registro → aplicación persistente creada con
    la escala/duración correctas (rounds con ancla, fallback out-of-combat, horas
    manual), `changes` del registro; SIN registro → no se crea nada (comportamiento
    actual preservado); Instant/X intacto;
  - choices: `choiceResolver` que elige la 2.ª alternativa → todos los objetivos no
    resistidos reciben esas `changes`; cancelar → ninguna aplicación; objetivo
    resistido no recibe nada.
- Barrido completo: los 71 `scripts/*.test.mjs` EXIT=0 y `npm run check` EXIT=0.

## E. Validación en vivo (tras verde)

Deploy dance + mundo `kkk` (CDP 9222): lanzar p. ej. Dark Mist sobre el goblin desde
un personaje con el hechizo → `sw25Effect` con `changes [combat.evasion -2]` y tarjeta
de evasión con `Effects: -2 (Dark Mist)`; probar el diálogo de elección con Petrovenom/
Paralyze; limpieza (removeSw25Effect + borrar mensajes); Foundry detenido; deploy
restaurado verificado por SHA-256. Informe en `reports/`.

## F. Fuera de alcance

- Marcadores para TODOS los hechizos temporizados (solo los ligados al registro).
- Riders condicionales o solo-en-texto (documentados en la exclusión).
- Definición de skill "Banish" y sus riders.
- Reducciones derivadas de valor fijo de monstruos para Shock Bomb (manual, RAW).
- Cualquier commit/push/deploy/release (no autorizado).
