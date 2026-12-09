import { jidNormalizedUser } from '@whiskeysockets/baileys'
import UserDb from '../../lib/database/UserDb.js'
import { getWaifuStats, simulateWaifuBattle } from '../../lib/waifuBattle.js'
import { sendImageSafe } from '../../lib/sendImageSafe.js'

const WIN_REWARD = 30

const digits = value => String(value || '').replace(/\D/g, '')

function asJid(value) {
  if (!value) return null
  const raw = String(value)
  return jidNormalizedUser(raw.includes('@') ? raw : `${raw}@s.whatsapp.net`)
}

// WhatsApp puede mandar la mención como @lid aunque el usuario tenga número.
// Se cruza contra los participantes del grupo para recuperar el JID real y no
// crear un usuario nuevo vacío al buscar el harem del rival.
function resolveTargetJid(m, participants = []) {
  const raw = m.mentionedJid?.[0] || m.quoted?.sender || null
  if (!raw) return null

  const norm = jidNormalizedUser(raw)
  const normDigits = digits(norm.split('@')[0])

  const participant = participants.find(p => {
    const ids = [p.id, p.lid, p.phoneNumber]
      .filter(Boolean)
      .map(asJid)
    return ids.some(id => id === norm || (normDigits && digits(id.split('@')[0]) === normDigits))
  })

  if (!participant) return norm
  const candidates = [participant.phoneNumber, participant.id, participant.lid].filter(Boolean).map(asJid)
  return candidates.find(id => id?.endsWith('@s.whatsapp.net')) || candidates[0] || norm
}

function isBotJid(jid, conn) {
  const target = jidNormalizedUser(jid)
  return [conn.user?.id, conn.user?.lid]
    .filter(Boolean)
    .some(id => jidNormalizedUser(id) === target)
}

function strongestIndex(characters) {
  let best = 0
  let bestPower = -1
  characters.forEach((character, index) => {
    const power = getWaifuStats(character).power
    if (power > bestPower) {
      bestPower = power
      best = index
    }
  })
  return best
}

function statsLine(stats) {
  return `⚔️ ATK *${stats.atk}* · 🛡️ DEF *${stats.def}* · ❤️ HP *${stats.hp}*`
}

function buildBattleCaption({ myLabel, rivalLabel, myChar, rivalChar, result }) {
  const { statsA, statsB } = result
  let txt = `*┏━━•❈ 🃏 DUELO DE WAIFUS ❈•━━┓*\n\n`
  txt += `> 🃏 ${myLabel}: *${myChar.name}*\n> ${statsLine(statsA)}\n\n`
  txt += `> 🃏 ${rivalLabel}: *${rivalChar.name}*\n> ${statsLine(statsB)}\n\n`
  txt += `*『 🎬 COMBATE 』*\n`

  for (const round of result.rounds) {
    txt += `> ${round.round}. ${round.attackerName} → ${round.defenderName}: *-${round.damage}*${round.crit ? ' ✨ ¡CRÍTICO!' : ''}\n`
  }

  txt += `\n*『 🏆 RESULTADO 』*\n`
  if (result.winner === 'a') {
    txt += `> 🥇 Ganó *${myChar.name}* (${myLabel})\n> ❤️ Vida restante: ${result.hpA}/${statsA.hp}\n`
  } else if (result.winner === 'b') {
    txt += `> 🥇 Ganó *${rivalChar.name}* (${rivalLabel})\n> ❤️ Vida restante: ${result.hpB}/${statsB.hp}\n`
  } else {
    txt += `> 🤝 Empate técnico — nadie cede.\n> ❤️ ${result.hpA}/${statsA.hp} vs ${result.hpB}/${statsB.hp}\n`
  }
  if (result.timeout) txt += `> ⏱️ Se agotaron las rondas; se decidió por vida restante.\n`
  txt += `*┗━━━━•❅•°•❈•°•❅•━━━━┛*`
  return txt
}

async function mostrarStats(m, ctx) {
  const { conn, args, usedPrefix, command } = ctx
  const user = await UserDb.findOrCreate(m.sender)
  const characters = user.data?.waifu?.characters || []
  if (!characters.length) {
    return m.reply(`*『 📭 』HAREM VACÍO*\n> Todavía no reclamaste ninguna waifu. Usá *.rw* y después *.c* para empezar.`)
  }

  const idx = parseInt(args[0])
  const index = Number.isInteger(idx) && idx >= 1 ? idx - 1 : strongestIndex(characters)
  const character = characters[index]
  if (!character) {
    return m.reply(`*『 ❌ 』NO ENCONTRADA*\n> No tenés ningún personaje en la posición *${idx}*. Mirá los números con *.harem*.`)
  }

  const panel = getWaifuStats(character)
  const caption = `*『 🃏 』CARTA DE ${character.name.toUpperCase()}*\n\n` +
    `> 📺 Serie: ${character.series || 'Desconocida'}\n` +
    `> ${panel.rarityLabel}\n` +
    `> ${statsLine(panel)}\n` +
    (panel.bonus ? `> ✨ Bono por favoritos: +${panel.bonus}\n` : '') +
    `\n> 💡 Para pelear: *${usedPrefix}duel @alguien* o *${usedPrefix}duel @alguien ${index + 1}*\n` +
    `> 🔎 Ver otra carta: *${usedPrefix}${command} <número>*`

  await sendImageSafe(conn, m.chat, {
    url: character.image,
    caption,
    quoted: m,
    logTag: 'WAIFU:stats',
  })
}

async function duelar(m, ctx) {
  const { conn, args, usedPrefix, participants } = ctx

  if (!m.isGroup) {
    return m.reply(`*『 👥 』SOLO GRUPOS.*\n> Los duelos de waifus se juegan en grupos.`)
  }

  const user = await UserDb.findOrCreate(m.sender)
  const myCharacters = user.data?.waifu?.characters || []
  if (!myCharacters.length) {
    return m.reply(`*『 📭 』HAREM VACÍO*\n> Necesitás reclamar al menos una waifu con *.rw* y *.c* antes de desafiar a alguien.`)
  }

  const targetJid = resolveTargetJid(m, participants)
  if (!targetJid) {
    return m.reply(
      `*『 ℹ️ 』USO*\n> ${usedPrefix}duel @usuario\n> ${usedPrefix}duel @usuario <tuCarta> <cartaRival>\n` +
      `> Ejemplo: *${usedPrefix}duel @Carlos 2 1*\n> Mirá tus cartas con *.harem*.`,
    )
  }
  if (jidNormalizedUser(targetJid) === jidNormalizedUser(m.sender)) {
    return m.reply(`*『 🤔 』No podés desafiarte a vos mismo.*`)
  }
  if (isBotJid(targetJid, conn)) {
    return m.reply(`*『 🤖 』No me desafíes a mí — todavía no tengo harem propio.*`)
  }

  const targetUser = await UserDb.findOrCreate(targetJid)
  const rivalCharacters = targetUser.data?.waifu?.characters || []
  if (!rivalCharacters.length) {
    return m.reply(`*『 📭 』SIN WAIFUS*\n> @${jidNormalizedUser(targetJid).split('@')[0]} todavía no reclamó ninguna waifu.`, { mentions: [targetJid] })
  }

  const indices = args.filter(arg => /^\d+$/.test(arg)).map(Number)
  const myIndex = indices[0] ? indices[0] - 1 : strongestIndex(myCharacters)
  const rivalIndex = indices[1] ? indices[1] - 1 : strongestIndex(rivalCharacters)

  const myChar = myCharacters[myIndex]
  const rivalChar = rivalCharacters[rivalIndex]
  if (!myChar) {
    return m.reply(`*『 ❌ 』No tenés una carta en la posición *${indices[0]}*. Mirá tu harem con *.harem*.`)
  }
  if (!rivalChar) {
    return m.reply(`*『 ❌ 』El rival no tiene una carta en la posición *${indices[1]}*.`)
  }

  const result = simulateWaifuBattle(myChar, rivalChar)
  const myLabel = `@${jidNormalizedUser(m.sender).split('@')[0]}`
  const rivalLabel = `@${jidNormalizedUser(targetJid).split('@')[0]}`

  // Persistimos el historial de victorias de cada carta y una recompensa
  // chica para el ganador. El perdedor no pierde monedas: es un juego, no
  // una apuesta forzada.
  if (result.winner === 'a') {
    myChar.battlesWon = (myChar.battlesWon || 0) + 1
    rivalChar.battlesLost = (rivalChar.battlesLost || 0) + 1
    user.coins += WIN_REWARD
  } else if (result.winner === 'b') {
    rivalChar.battlesWon = (rivalChar.battlesWon || 0) + 1
    myChar.battlesLost = (myChar.battlesLost || 0) + 1
    targetUser.coins += WIN_REWARD
  }
  await user.save()
  await targetUser.save()

  const caption = buildBattleCaption({ myLabel, rivalLabel, myChar, rivalChar, result })
    + `\n> 💰 Recompensa: *${result.winner === 'draw' ? 'ninguna' : `${WIN_REWARD} monedas`}*`
    + `\n> 📊 Cartas: ${myChar.name} (${myChar.battlesWon || 0}W/${myChar.battlesLost || 0}L) vs ${rivalChar.name} (${rivalChar.battlesWon || 0}W/${rivalChar.battlesLost || 0}L)`

  const winnerChar = result.winner === 'a' ? myChar : result.winner === 'b' ? rivalChar : myChar

  await sendImageSafe(conn, m.chat, {
    url: winnerChar.image,
    caption,
    quoted: m,
    extra: { mentions: [m.sender, targetJid] },
    logTag: 'WAIFU:duel',
  })
}

const handler = async (m, ctx) => {
  if (['waifustats', 'wstats'].includes(ctx.command)) return mostrarStats(m, ctx)
  return duelar(m, ctx)
}

handler.help = ['duel @usuario [tuCarta] [cartaRival]', 'waifustats [numero]']
handler.desc = 'Peleá con tus waifus reclamadas en un duelo de cartas con ATK/DEF/HP. El ganador suma monedas.'
handler.tags = ['anime']
handler.command = ['duel', 'wb', 'waifuduel', 'peleawaifu', 'batallawaifu', 'waifustats', 'wstats']
handler.groupOnly = true

export default handler
