import config from '../../config.js'
import { akinator, THEMES, ANSWERS } from '../../lib/Akinator.js'
import { sendImageSafe, sendRich } from '../../lib/sendImageSafe.js'

const sessions = new Map()
const TIMEOUT_MS = 5 * 60 * 1000
const TEMA_IMAGE = 'https://i.ibb.co/35S18d98/1535456306-275056-1535472304-noticia-normal.jpg'

function sessionKey(chatId, userId) { return `${chatId}:${userId}` }

function clearSession(key) {
  const s = sessions.get(key)
  if (s?.timer) clearTimeout(s.timer)
  sessions.delete(key)
}

function footer() {
  return global.botname || config.botName
}

function norm(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function esComando(text) {
  return config.prefix.test(String(text || '').trim())
}

function listaBotones(text, rows) {
  return [{
    text,
    sections: [{
      title: '✧ Tu respuesta ✧',
      rows,
    }],
  }]
}

function enviarTextoConBotones(conn, m, caption, buttons, logTag) {
  const payload = {
    text: caption,
    footer: footer(),
    buttons,
    headerType: 1,
  }
  return sendRich(conn, m.chat, payload, { quoted: m, logTag })
    .then(ok => ok ? true : sendRich(conn, m.chat, { text: caption }, { quoted: m, logTag: `${logTag}:plano` }))
}

async function enviarTemas(conn, m) {
  const text = `*🎩 ¡Hola! Soy Akinator, el genio de la web.*\n\n` +
    `> Pensá en un personaje famoso (anime, película, serie, real...), un animal o un objeto.\n` +
    `> _Con solo unas pocas preguntas, lo adivinaré._\n\n` +
    `> 🧠 *¿Listo? Elegí un tema para comenzar:*\n` +
    `> 1️⃣ Personaje · 2️⃣ Animal · 3️⃣ Objeto (inglés)\n` +
    `> _Podés tocar la lista o responder con el número._`

  const buttons = listaBotones('Elegir tema 🎯', [
    { title: '🧑 Personaje', description: 'Anime, serie, película, real...', id: 'aki_tema_personaje' },
    { title: '🐾 Animal', description: 'Cualquier animal', id: 'aki_tema_animal' },
    { title: '📦 Objeto', description: 'Objetos y cosas (preguntas en inglés)', id: 'aki_tema_objeto' },
  ])

  await sendImageSafe(conn, m.chat, {
    url: TEMA_IMAGE,
    caption: text,
    quoted: m,
    extra: { footer: footer(), buttons },
    imageExtra: { headerType: 4 },
    textExtra: { headerType: 1 },
    logTag: 'AKINATOR:temas',
  })
}

function captionPregunta(game) {
  const step = game.getStep()
  const progression = game.getProgression()
  return `*┏━━•❈ 🎩 AKINATOR ❈•━━┓*\n\n` +
    `> 🧠 *Paso:* ${step}\n` +
    `> 📊 *Confianza:* ${progression.toFixed(1)}%\n\n` +
    `> ❓ *${game.getQuestion()}*\n\n` +
    `> 1️⃣ Sí · 2️⃣ No · 3️⃣ No sé\n` +
    `> 4️⃣ Probablemente · 5️⃣ Probablemente no\n` +
    `${step > 0 ? '> ↩️ *atrás* para volver\n' : ''}` +
    `> 🛑 *salir* para terminar\n\n` +
    `> _Tocá la lista o respondé con el número/palabra._\n` +
    `*┗━━━━•❅•°•❈•°•❅•━━━━┛*`
}

async function enviarPregunta(conn, m, game) {
  const rows = [
    { title: '✅ Sí', description: '', id: 'aki_yes' },
    { title: '❌ No', description: '', id: 'aki_no' },
    { title: '🤷 No sé', description: '', id: 'aki_idk' },
    { title: '🟡 Probablemente', description: '', id: 'aki_probably' },
    { title: '🟠 Probablemente no', description: '', id: 'aki_probablynot' },
  ]
  if (game.getStep() > 0) rows.push({ title: '↩️ Atrás', description: 'Volver a la pregunta anterior', id: 'aki_back' })
  rows.push({ title: '🛑 Salir', description: 'Terminar la partida', id: 'aki_stop' })

  await enviarTextoConBotones(conn, m, captionPregunta(game), listaBotones('Responder 💬', rows), 'AKINATOR:pregunta')
}

async function enviarProposicion(conn, m, prop) {
  const text = `*┏━━•❈ 🎩 ¡LO SÉ! ❈•━━┓*\n\n` +
    `> 🎯 *Creo que es...*\n` +
    `> 👤 *${prop.name}*\n` +
    `> 📝 ${prop.description || ''}\n\n` +
    `> 1️⃣ ¡Sí, es ese! · 2️⃣ No es ese\n` +
    `*┗━━━━•❅•°•❈•°•❅•━━━━┛*`

  const buttons = listaBotones('¿Es correcto? 🤔', [
    { title: '✅ ¡Sí, es ese!', description: 'Akinator ganó', id: 'aki_si_es' },
    { title: '❌ No es ese', description: 'Esta vez perdiste', id: 'aki_no_es' },
  ])

  await sendImageSafe(conn, m.chat, {
    url: prop.photo,
    caption: text,
    quoted: m,
    extra: { footer: footer(), buttons },
    imageExtra: { headerType: 4 },
    textExtra: { headerType: 1 },
    logTag: 'AKINATOR:propuesta',
  })
}

function mapTema(accion) {
  return {
    aki_tema_personaje: { theme: THEMES.Character, label: 'personaje (anime, serie, película, real...)' },
    aki_tema_animal: { theme: THEMES.Animals, label: 'animal' },
    aki_tema_objeto: { theme: THEMES.Objects, label: 'objeto' },
  }[accion] || null
}

// Las listas nativas de WhatsApp no responden en todas las versiones/cuentas.
// Este mapa permite jugar escribiendo el número o la palabra, sin depender del
// toque del botón.
function mapTextoAAccion(texto, state) {
  const t = norm(texto)
  if (!t) return null

  if (state === 'choosing_theme') {
    if (['1', 'personaje', 'personajes', 'character'].includes(t)) return 'aki_tema_personaje'
    if (['2', 'animal', 'animales'].includes(t)) return 'aki_tema_animal'
    if (['3', 'objeto', 'objetos', 'object'].includes(t)) return 'aki_tema_objeto'
    return null
  }

  if (state === 'proposing') {
    if (['1', 'si', 'sí', 'es ese', 'correcto', 'acerto', 'acertaste'].includes(t)) return 'aki_si_es'
    if (['2', 'no', 'no es', 'no es ese', 'incorrecto', 'fallaste'].includes(t)) return 'aki_no_es'
    return null
  }

  if (state === 'playing') {
    if (['1', 'si', 'sí', 'yes'].includes(t)) return 'aki_yes'
    if (['2', 'no'].includes(t)) return 'aki_no'
    if (['3', 'nose', 'no se', 'idk'].includes(t)) return 'aki_idk'
    if (['4', 'probablemente', 'prob', 'probable'].includes(t)) return 'aki_probably'
    if (['5', 'probablemente no', 'probablementeno', 'prob no'].includes(t)) return 'aki_probablynot'
    if (['atras', 'volver', 'back', 'b'].includes(t)) return 'aki_back'
    if (['salir', 'stop', 'terminar', 'cancelar'].includes(t)) return 'aki_stop'
  }

  return null
}

const answerMap = {
  aki_yes: ANSWERS.Yes,
  aki_no: ANSWERS.No,
  aki_idk: ANSWERS.IDontKnow,
  aki_probably: ANSWERS.Probably,
  aki_probablynot: ANSWERS.ProbablyNot,
}

async function procesarAccion(conn, m, key, session, accion) {
  const resetTimer = () => {
    if (session.timer) clearTimeout(session.timer)
    session.timer = setTimeout(() => clearSession(key), TIMEOUT_MS)
  }

  if (session.state === 'choosing_theme') {
    const tema = mapTema(accion)
    if (!tema) return resetTimer()

    await m.reply(`*『 ⏳ 』Iniciando Akinator...*\n> _Pensá en un ${tema.label}._`)

    let game
    try {
      game = await akinator('es', tema.theme)
    } catch (error) {
      clearSession(key)
      return m.reply(`*『 ❌ 』ERROR.*\n> No se pudo conectar con Akinator: ${error.message}`)
    }

    session.state = 'playing'
    session.game = game
    resetTimer()
    await enviarPregunta(conn, m, game)
    return
  }

  if (session.state === 'playing') {
    const game = session.game

    if (accion === 'aki_stop') {
      clearSession(key)
      return m.reply(`*『 🛑 』PARTIDA TERMINADA.*\n> Akinator no pudo adivinar tu personaje... ¡esta vez! 😏`)
    }

    if (accion === 'aki_back') {
      try {
        await game.back()
        resetTimer()
        await enviarPregunta(conn, m, game)
      } catch {
        resetTimer()
        await m.reply(`*『 ❕ 』No podés retroceder más.*`)
      }
      return
    }

    if (!(accion in answerMap)) return resetTimer()

    let result
    try {
      result = await game.answer(answerMap[accion])
    } catch (error) {
      clearSession(key)
      return m.reply(`*『 ❌ 』ERROR.*\n> ${error.message}`)
    }

    // Akinator se rinde (ko) cuando no puede adivinar: hay que cerrar la
    // partida en vez de seguir pidiendo respuestas para siempre.
    if (result.ko) {
      clearSession(key)
      return m.reply(`*『 🤔 』¡GANASTE VOS!*\n> Akinator se rindió, no pudo adivinar tu personaje. ¡Sos único! 🏆`)
    }

    if (result.won && result.proposition) {
      session.state = 'proposing'
      session.prop = result.proposition
      resetTimer()
      await enviarProposicion(conn, m, result.proposition)
      return
    }

    resetTimer()
    await enviarPregunta(conn, m, game)
    return
  }

  if (session.state === 'proposing') {
    if (accion === 'aki_si_es') {
      const prop = session.prop
      clearSession(key)
      await sendImageSafe(conn, m.chat, {
        url: prop?.photo,
        caption: `*『 🎉 』¡LO SABÍA!*\n> Akinator siempre gana 😏\n> 👤 *${prop?.name}*`,
        quoted: m,
        logTag: 'AKINATOR:acierto',
      })
      return
    }

    if (accion === 'aki_no_es') {
      clearSession(key)
      return m.reply(`*『 🤔 』¡Esta vez ganaste vos!*\n> Akinator no pudo adivinar tu personaje. ¡Sos único! 🏆`)
    }

    resetTimer()
  }
}

const handler = async (m, { conn, command }) => {
  const key = sessionKey(m.chat, m.sender)

  if (['akinator', 'aki'].includes(command)) {
    if (sessions.has(key)) {
      return m.reply(`*『 🎩 』YA EN JUEGO.*\n> Ya tenés una partida activa. Respondé con la lista/número o usá *.akistop* para salir.`)
    }
    // La sesión se registra antes de enviar la imagen: si el jugador responde
    // rápido (o el envío tarda), la respuesta no se pierde por no encontrar
    // sesión todavía.
    sessions.set(key, { state: 'choosing_theme', timer: setTimeout(() => clearSession(key), TIMEOUT_MS) })
    await enviarTemas(conn, m)
    return
  }

  if (command === 'akistop') {
    if (!sessions.has(key)) return m.reply(`*『 ❕ 』SIN PARTIDA.*\n> No tenés ninguna partida activa.`)
    clearSession(key)
    return m.reply(`*『 🛑 』PARTIDA TERMINADA.*\n> Tu sesión de Akinator fue cerrada.`)
  }

  const session = sessions.get(key)
  if (!session) return
  if (session.timer) { clearTimeout(session.timer); session.timer = null }

  await procesarAccion(conn, m, key, session, command)
}

// Respaldo por texto: si la lista nativa no responde, el jugador puede
// escribir "1", "sí", "atrás", etc. Solo actúa sobre la sesión de quien
// escribe, y nunca sobre comandos con prefijo ni respuestas de botón.
handler.all = async (m, ctx) => {
  if (m.fromMe || m.isBaileys || !m.sender || !m.message) return
  if (m.responseId) return
  const body = String(m.body || '').trim()
  if (!body || esComando(body)) return

  const key = sessionKey(m.chat, m.sender)
  const session = sessions.get(key)
  if (!session) return

  const accion = mapTextoAAccion(body, session.state)
  if (!accion) return

  if (session.timer) { clearTimeout(session.timer); session.timer = null }
  await procesarAccion(ctx.conn, m, key, session, accion)
}

handler.help = ['akinator']
handler.desc = 'El genio adivina en qué personaje, animal u objeto estás pensando. Se puede jugar con botones o escribiendo números.'
handler.tags = ['juegos']
handler.command = [
  'akinator', 'aki', 'akistop',
  'aki_tema_personaje', 'aki_tema_animal', 'aki_tema_objeto',
  'aki_yes', 'aki_no', 'aki_idk', 'aki_probably', 'aki_probablynot',
  'aki_back', 'aki_stop', 'aki_si_es', 'aki_no_es'
]
handler.noRegister = true
export default handler
