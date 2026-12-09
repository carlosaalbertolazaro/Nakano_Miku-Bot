import assert from 'node:assert/strict'
import test from 'node:test'
import { getWaifuStats, simulateWaifuBattle } from '../lib/waifuBattle.js'

test('las estadísticas escalan por rareza y favoritos', () => {
  const comun = getWaifuStats({ rarity: 'comun', favorites: 0 })
  const legendaria = getWaifuStats({ rarity: 'legendaria', favorites: 20000 })

  assert.ok(legendaria.atk > comun.atk)
  assert.ok(legendaria.def > comun.def)
  assert.ok(legendaria.hp > comun.hp)
  assert.equal(legendaria.power, legendaria.atk + legendaria.def + legendaria.hp)
  assert.equal(legendaria.rarityLabel, '🌈 Legendaria')
})

test('un duelo siempre termina dentro del límite de rondas', () => {
  const a = { name: 'A', rarity: 'rara', favorites: 1000 }
  const b = { name: 'B', rarity: 'epica', favorites: 5000 }

  for (let i = 0; i < 50; i++) {
    const result = simulateWaifuBattle(a, b)
    assert.ok(['a', 'b', 'draw'].includes(result.winner))
    assert.ok(result.rounds.length > 0)
    assert.ok(result.rounds.length <= 20)
    assert.ok(result.hpA >= 0 && result.hpB >= 0)
  }
})

test('un personaje mucho más fuerte gana la gran mayoría de las veces', () => {
  const debil = { name: 'Débil', rarity: 'comun', favorites: 0 }
  const fuerte = { name: 'Fuerte', rarity: 'legendaria', favorites: 20000 }

  let victorias = 0
  for (let i = 0; i < 100; i++) {
    if (simulateWaifuBattle(fuerte, debil).winner === 'a') victorias++
  }
  assert.ok(victorias >= 80)
})
