import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { prepareWAMessageMedia } from '@whiskeysockets/baileys'
import {
  detectImageMimetype,
  getImageMeta,
  patchConnectionMedia,
  sendImageSafe,
} from '../lib/sendImageSafe.js'

const jpegBuffer = () => readFile(new URL('../assets/menu/miku-2.jpg', import.meta.url))
const fakeUpload = async () => ({ mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' })

test('detecta el mimetype real de la imagen', async () => {
  const buffer = await jpegBuffer()
  assert.equal(detectImageMimetype(buffer), 'image/jpeg')
  assert.equal(detectImageMimetype(Buffer.from('<html>error</html>')), null)
})

test('completa mimetype, thumbnail y dimensiones aunque Baileys no tenga sharp', async () => {
  const buffer = await jpegBuffer()
  const meta = await getImageMeta(buffer)

  assert.equal(meta.mimetype, 'image/jpeg')
  assert.ok(meta.width > 0 && meta.height > 0)
  assert.ok(meta.jpegThumbnail.length > 100)

  // Verificación contra Baileys real: antes del fix el imageMessage salía con
  // mimetype null, sin jpegThumbnail y sin dimensiones, y WhatsApp lo descartaba.
  const media = await prepareWAMessageMedia({ image: buffer, ...meta }, { upload: fakeUpload })
  assert.equal(media.imageMessage.mimetype, 'image/jpeg')
  assert.ok(media.imageMessage.jpegThumbnail.length > 0)
  assert.ok(media.imageMessage.width > 0)
})

test('un caption demasiado largo se manda como texto aparte en vez de desaparecer', async () => {
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload) } }
  const buffer = await jpegBuffer()

  const result = await sendImageSafe(conn, 'chat@s.whatsapp.net', {
    buffer,
    caption: 'x'.repeat(1100),
    logTag: 'TEST',
  })

  assert.deepEqual(result, { sent: true, image: true, captionSplit: true })
  assert.equal(sent.length, 2)
  assert.ok(sent[0].image)
  assert.equal(sent[0].caption, '')
  assert.equal(sent[1].text.length, 1100)
})

test('un caption corto sigue yendo integrado con la foto en un solo mensaje', async () => {
  const sent = []
  const conn = { sendMessage: async (_chat, payload) => { sent.push(payload) } }
  const buffer = await jpegBuffer()

  const result = await sendImageSafe(conn, 'chat@s.whatsapp.net', {
    buffer,
    caption: 'Hola Miku',
    logTag: 'TEST',
  })

  assert.deepEqual(result, { sent: true, image: true, captionSplit: false })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].caption, 'Hola Miku')
  assert.equal(sent[0].mimetype, 'image/jpeg')
})

test('si la imagen no se puede enviar, cae al texto y lo informa', async () => {
  const sent = []
  const conn = {
    sendMessage: async (_chat, payload) => {
      if (payload.image) throw new Error('upload failed')
      sent.push(payload)
    },
  }

  const result = await sendImageSafe(conn, 'chat@s.whatsapp.net', {
    buffer: await jpegBuffer(),
    caption: 'texto de respaldo',
    logTag: 'TEST',
  })

  assert.deepEqual(result, { sent: true, image: false })
  assert.equal(sent[0].text, 'texto de respaldo')
})

test('el parche global completa las imágenes de plugins que no usan sendImageSafe', async () => {
  const sent = []
  const conn = patchConnectionMedia({ sendMessage: async (_chat, payload) => { sent.push(payload) } })
  const buffer = await jpegBuffer()

  await conn.sendMessage('chat@s.whatsapp.net', { image: buffer, caption: 'roleplay' })
  assert.equal(sent[0].mimetype, 'image/jpeg')
  assert.ok(sent[0].jpegThumbnail.length > 100)
  assert.equal(sent[0].caption, 'roleplay')

  // Idempotente y sin tocar mensajes de texto ni imágenes por URL.
  patchConnectionMedia(conn)
  await conn.sendMessage('chat@s.whatsapp.net', { text: 'hola' })
  await conn.sendMessage('chat@s.whatsapp.net', { image: { url: 'https://example.com/a.jpg' } })
  assert.deepEqual(sent[1], { text: 'hola' })
  assert.deepEqual(sent[2], { image: { url: 'https://example.com/a.jpg' } })
})
