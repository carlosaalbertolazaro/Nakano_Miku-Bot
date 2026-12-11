import * as baileysMod from '@whiskeysockets/baileys'
import { sendVideoAsSticker } from './sticker.js'
import { createSoundStickerMedia, SOUND_STICKER_DURATION } from './soundStickerMedia.js'
import { withTimeout } from './sendImageSafe.js'

// Subir el WebP y el OGG y relayar el mensaje son operaciones de red. Si el
// servidor de WhatsApp no responde, sin techo de tiempo la tarea queda colgada
// y bloquea la cola del chat (ver lib/sendImageSafe.js). El techo es amplio
// porque hay dos subidas, pero acotado.
const COMPOSITE_TIMEOUT_MS = 45_000

const pkg = baileysMod.default && typeof baileysMod.default === 'object'
  ? { ...baileysMod.default, ...baileysMod }
  : baileysMod
const { generateWAMessageFromContent, prepareWAMessageMedia, proto } = pkg

export function isSoundStickerSupported() {
  const StickerMessage = proto?.Message?.StickerMessage
  if (
    typeof prepareWAMessageMedia !== 'function' ||
    typeof generateWAMessageFromContent !== 'function' ||
    !StickerMessage
  ) return false

  // Baileys oficial 7.x: tiene audioMessage en prototype pero no en fields.
  // El wire type para audioMessage (campo 26, wire type 2 = length-delimited)
  // se codifica como: tag = (field << 3) | wireType = (26 << 3) | 2 = 210 = 0xD2
  // Luego length-delimited empieza con la longitud. La prueba de encode
  // debe dar un buffer que empiece con 0xD2 seguido de la longitud.
  if (!Object.prototype.hasOwnProperty.call(StickerMessage.prototype || {}, 'audioMessage')) {
    return false
  }

  try {
    const encoded = StickerMessage.encode({
      audioMessage: { mimetype: 'audio/ogg; codecs=opus' },
    }).finish()
    // Oficial 7.x: encoded[0] = 0xD2 (tag), encoded[1] = longitud del audioMessage
    return encoded[0] === 0xD2 && encoded.length > 2
  } catch {
    return false
  }
}

export async function sendComposite(conn, jid, sticker, audio, quoted) {
  const [stickerMedia, audioMedia] = await Promise.all([
    withTimeout(
      prepareWAMessageMedia({ sticker }, { upload: conn.waUploadToServer }),
      COMPOSITE_TIMEOUT_MS,
      'subida del sticker animado',
    ),
    withTimeout(
      prepareWAMessageMedia(
        {
          audio,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: false,
          seconds: SOUND_STICKER_DURATION,
        },
        { upload: conn.waUploadToServer },
      ),
      COMPOSITE_TIMEOUT_MS,
      'subida del audio del sticker',
    ),
  ])

  const stickerMessage = stickerMedia?.stickerMessage
  const audioMessage = audioMedia?.audioMessage
  if (!stickerMessage || !audioMessage) {
    throw new Error('Baileys no pudo preparar los archivos del sound sticker.')
  }

  stickerMessage.isAnimated = true
  stickerMessage.audioMessage = {
    ...audioMessage,
    mimetype: 'audio/ogg; codecs=opus',
    seconds: SOUND_STICKER_DURATION,
    ptt: false,
  }

  const waMessage = generateWAMessageFromContent(
    jid,
    { stickerMessage },
    { quoted },
  )
  await withTimeout(
    conn.relayMessage(jid, waMessage.message, { messageId: waMessage.key.id }),
    COMPOSITE_TIMEOUT_MS,
    'envío del sound sticker',
  )
}

/**
 * Intenta enviar un sound sticker y siempre conserva un fallback animado.
 * Devuelve el motivo del fallback para que el comando pueda informarlo.
 */
export async function sendVideoAsSoundSticker(conn, jid, videoBuffer, m, options = {}) {
  if (!isSoundStickerSupported()) {
    await sendVideoAsSticker(conn, jid, videoBuffer, m, options)
    return { sound: false, reason: 'unsupported' }
  }

  let media
  try {
    media = await createSoundStickerMedia(videoBuffer, options)
  } catch (error) {
    console.error('[SOUND STICKER] Falló la conversión dual; se usará sticker normal:', error.message)
    await sendVideoAsSticker(conn, jid, videoBuffer, m, options)
    return { sound: false, reason: 'conversion-failed', error }
  }

  try {
    if (!media.audio) {
      await conn.sendMessage(jid, { sticker: media.sticker }, { quoted: m })
      return { sound: false, reason: 'no-audio' }
    }

    try {
      await sendComposite(conn, jid, media.sticker, media.audio, m)
      return { sound: true }
    } catch (error) {
      console.error('[SOUND STICKER] Falló el envío compuesto; se usará sticker normal:', error.message)
      await conn.sendMessage(jid, { sticker: media.sticker }, { quoted: m })
      return { sound: false, reason: 'send-failed', error }
    }
  } finally {
    await media.cleanup()
  }
}
