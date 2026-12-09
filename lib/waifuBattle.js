// Sistema de combate de waifus estilo cartas: cada personaje reclamado se
// convierte en una carta con ATK/DEF/HP derivados de su rareza y de sus
// favoritos en MyAnimeList. Se mantiene separado de lib/ygo.js (las cartas
// reales de Yu-Gi-Oh) para no mezclar inventarios ni economías.
import { RARITY_TIERS } from './animeRarity.js'

export const BASE_STATS = {
  legendaria: { atk: 2800, def: 2000, hp: 3200 },
  epica: { atk: 2200, def: 1600, hp: 2600 },
  rara: { atk: 1700, def: 1200, hp: 2100 },
  comun: { atk: 1200, def: 900, hp: 1600 },
}

// Los favoritos de MAL son una medida pública de popularidad: se usan con
// raíz cuadrada para que un personaje con 20.000 no aplaste siempre a uno con
// 5.000, pero sí tenga ventaja. El bono se topa para que nadie quede inmortal.
export function getWaifuStats(character = {}) {
  const base = BASE_STATS[character.rarity] || BASE_STATS.comun
  const favorites = Math.max(0, Number(character.favorites) || 0)
  const bonus = Math.min(800, Math.floor(Math.sqrt(favorites) * 2))

  const atk = base.atk + bonus
  const def = base.def + Math.floor(bonus * 0.6)
  const hp = base.hp + bonus

  return {
    atk,
    def,
    hp,
    bonus,
    power: atk + def + hp,
    rarityLabel: RARITY_TIERS[character.rarity]?.label || character.rarity || 'Común',
  }
}

/**
 * Resuelve un duelo completo. No modifica los personajes: devuelve el relato
 * de las rondas y el ganador para que el comando decida qué persistir.
 */
export function simulateWaifuBattle(charA, charB, { rng = Math.random, maxRounds = 20 } = {}) {
  const statsA = getWaifuStats(charA)
  const statsB = getWaifuStats(charB)

  let hpA = statsA.hp
  let hpB = statsB.hp
  let turn = 'a'
  let round = 0
  const rounds = []

  while (hpA > 0 && hpB > 0 && round < maxRounds) {
    round++

    const atk = turn === 'a' ? statsA : statsB
    const def = turn === 'a' ? statsB : statsA
    const attackerName = turn === 'a' ? charA.name : charB.name
    const defenderName = turn === 'a' ? charB.name : charA.name

    // El DEF reduce el daño, pero nunca lo anula del todo: así una carta muy
    // defensiva no vuelve el duelo infinito.
    const base = Math.max(50, atk.atk - Math.floor(def.def * 0.45))
    const variance = 0.85 + rng() * 0.3
    let damage = Math.max(30, Math.floor(base * variance))
    const crit = rng() < 0.12
    if (crit) damage = Math.floor(damage * 1.5)

    if (turn === 'a') hpB = Math.max(0, hpB - damage)
    else hpA = Math.max(0, hpA - damage)

    rounds.push({
      round,
      attacker: turn,
      attackerName,
      defenderName,
      damage,
      crit,
      hpA,
      hpB,
    })

    if (hpA <= 0 || hpB <= 0) break
    turn = turn === 'a' ? 'b' : 'a'
  }

  let winner
  if (hpA <= 0 && hpB <= 0) winner = 'draw'
  else if (hpA <= 0) winner = 'b'
  else if (hpB <= 0) winner = 'a'
  else {
    // Se agotaron las rondas: gana quien conservó mayor porcentaje de vida.
    const ratioA = hpA / statsA.hp
    const ratioB = hpB / statsB.hp
    winner = ratioA === ratioB ? 'draw' : ratioA > ratioB ? 'a' : 'b'
  }

  return {
    winner,
    rounds,
    statsA,
    statsB,
    hpA,
    hpB,
    roundsCount: round,
    timeout: round >= maxRounds && hpA > 0 && hpB > 0,
  }
}
