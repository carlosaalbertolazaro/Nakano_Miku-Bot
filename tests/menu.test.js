import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import * as caches from '../lib/caches.js'
import { plugins } from '../handler.js'
import roleplayHandler from '../plugins/P-ROLEPLAY/roleplay-actions.js'
import menuHandler from '../plugins/P-INFO/info-menu.js'
import { ACTIONS, ROLEPLAY_ACTION_COUNT } from '../lib/roleplayCatalog.js'

// info-menu importa el índice del handler, cuyas cachés tienen temporizadores.
after(() => {
  for (const cache of Object.values(caches)) cache.close()
})

function mockJpegDownload(t) {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  // Cabecera JPEG real + relleno: looksLikeImage() exige un mínimo de bytes
  // para no confundir una página HTML de error con una imagen.
  const bytes = new Uint8Array(32)
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  globalThis.fetch = async () => ({
    ok: true,
    arrayBuffer: async () => bytes,
  })
}

test('el menú original envía la foto y toda la información en el mismo mensaje', async t => {
  mockJpegDownload(t)
  const sent = []
  const replies = []
  const m = {
    chat: 'test@s.whatsapp.net',
    pushName: 'Carlos',
    reply: async text => replies.push(text),
  }
  const conn = {
    botname: 'Miku',
    sendMessage: async (_chat, payload) => sent.push(payload),
  }

  await menuHandler(m, { conn, usedPrefix: '.', isOwner: false, command: 'menu', args: [], groupDb: null })

  assert.equal(sent.length, 1)
  assert.equal(replies.length, 0)
  assert.ok(Buffer.isBuffer(sent[0].image))
  assert.equal(sent[0].image.subarray(0, 3).toString('hex'), 'ffd8ff')
  assert.match(sent[0].caption, /^\*┏━━•❈ 🤖 Miku ❈•━━┓\*/)
  assert.ok(sent[0].caption.includes('*『 📊 ESTADÍSTICAS 』*'))
  assert.ok(sent[0].caption.includes('*Creador:*'))
  assert.ok(sent[0].caption.includes('*Activo:*'))
  assert.ok(sent[0].caption.includes('*『 📁 CATEGORÍAS 』*'))
})

test('las categorías originales también integran la foto y su descripción', async t => {
  mockJpegDownload(t)
  plugins['test/info.js'] = {
    help: ['ping'],
    desc: 'Comprobar la latencia del bot.',
    tags: ['info'],
    command: ['ping'],
  }
  t.after(() => { delete plugins['test/info.js'] })
  const sent = []
  const replies = []
  const m = { chat: 'test@s.whatsapp.net', reply: async text => replies.push(text) }
  const conn = { sendMessage: async (_chat, payload) => sent.push(payload) }

  await menuHandler(m, {
    conn,
    usedPrefix: '.',
    isOwner: false,
    command: 'menu',
    args: ['info'],
    groupDb: null,
  })

  assert.equal(sent.length, 1)
  assert.equal(replies.length, 0)
  assert.ok(Buffer.isBuffer(sent[0].image))
  assert.ok(sent[0].caption.includes('INFORMACIÓN'))
  assert.ok(sent[0].caption.includes('✧ *.ping*'))
  assert.ok(sent[0].caption.includes('Comprobar la latencia del bot.'))
})

test('el catálogo independiente conserva las 60 acciones, incluidos kill y bleh', () => {
  const commands = Object.keys(ACTIONS)
  assert.equal(ROLEPLAY_ACTION_COUNT, 60)
  assert.equal(new Set(commands).size, commands.length)
  assert.equal(ACTIONS.kill.endpoint, 'shoot')
  assert.equal(ACTIONS.matar.endpoint, 'shoot')
  assert.equal(ACTIONS.bleh.endpoint, 'bleh')
  assert.equal(ACTIONS.lengua.endpoint, 'bleh')
})

test('kill está registrado y explica cómo elegir el destinatario', async () => {
  assert.deepEqual(roleplayHandler.command, Object.keys(ACTIONS))
  const replies = []
  const m = {
    sender: '123@s.whatsapp.net',
    mentionedJid: [],
    quoted: null,
    reply: async text => replies.push(text),
  }

  await roleplayHandler(m, { conn: {}, command: 'kill', usedPrefix: '.' })

  assert.equal(replies.length, 1)
  assert.match(replies[0], /Mencioná a alguien o respondé a su mensaje/)
  assert.match(replies[0], /\.kill @usuario/)
})
