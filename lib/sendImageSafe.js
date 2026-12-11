// Baileys puede recibir { image: { url } } y bajar la imagen él mismo, pero
// sin ningún timeout propio: si el servidor de origen (ibb.co, MyAnimeList,
// PokeAPI, YGOPRODeck, etc.) tarda o no responde, esa tarea de envío queda
// colgada en la cola de salida del chat (lib/queue.js, tope de 60s) y
// bloquea TODO lo que le siga en ese mismo chat hasta que expire el timeout
// — reportado en vivo por Carlos: comandos que dejaban de responder justo
// después de un .menu/.menú casino, con "[QUEUE:...] Timeout" en consola.
// Bajando la imagen acá con timeout propio (bastante más corto) evitamos
// ese cuelgue: si falla, el que llama puede caer a solo texto en vez de
// dejar la cola entera esperando.
import chalk from 'chalk'

const IMAGE_FETCH_TIMEOUT_MS = 12000
const IMAGE_SEND_TIMEOUT_MS = 20000
// WhatsApp descarta silenciosamente captions de media más largos que ~1024
// caracteres: el mensaje se "envía" sin error pero no se ve nada. Es lo que
// pasaba con el menú principal, cuyo caption completo supera ese tope.
const MAX_IMAGE_CAPTION = 1000

export function withTimeout(promise, ms, label = 'operación') {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout de ${ms}ms en ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export async function fetchImageBuffer(url) {
  if (!url) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        // Algunos CDN (MyAnimeList, ibb.co) responden 403 a requests sin
        // User-Agent de navegador, sobre todo desde IPs de datacenter.
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
      },
    })
    if (!res.ok) {
      console.error(chalk.bold.yellow('[IMG:fetch]'), `${res.status} ${res.statusText} — ${url}`)
      return null
    }
    return Buffer.from(await res.arrayBuffer())
  } catch (error) {
    console.error(chalk.bold.yellow('[IMG:fetch]'), `${error.message} — ${url}`)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Detecta los formatos que WhatsApp acepta como imagen. Evita reenviar una
// página de error HTML que algún CDN devolvió con status 200 (pasó con
// proveedores de imágenes que interceptan hotlinks), que Baileys rechazaría
// recién al subir el archivo y trabaría la cola del chat.
export function looksLikeImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true
  // GIF: "GIF8"
  if (buffer.subarray(0, 4).toString('latin1') === 'GIF8') return true
  // WebP: "RIFF" .... "WEBP"
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return true
  return false
}

export function detectImageMimetype(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

// IMPORTANTE (bug real encontrado): el fork de Baileys solo completa el
// imageMessage (mimetype, jpegThumbnail, width/height) si encuentra sharp,
// @napi-rs/image o un jimp MODERNO (exporta `Jimp` nombrado). Este proyecto usa
// jimp clásico (solo export default), así que Baileys swallow-eva el error
// ("failed to obtain extra info") y terminaba subiendo una imagen SIN mimetype
// ni thumbnail: WhatsApp la descartaba y el usuario no veía nada, aunque el
// sendMessage no lanzara error. Generando nosotros esos campos, el payload
// queda completo sin depender de librerías nativas en el hosting.
let jimpPromise = null
function getJimp() {
  if (!jimpPromise) {
    jimpPromise = import('jimp').then(m => m.default || m).catch(() => null)
  }
  return jimpPromise
}

const imageMetaCache = new WeakMap()

export function getImageMeta(buffer) {
  if (!Buffer.isBuffer(buffer)) return Promise.resolve({})
  if (imageMetaCache.has(buffer)) return imageMetaCache.get(buffer)

  const promise = (async () => {
    const meta = {}
    const mimetype = detectImageMimetype(buffer)
    if (mimetype) meta.mimetype = mimetype

    const Jimp = await getJimp()
    if (Jimp?.read) {
      try {
        const img = await Jimp.read(buffer)
        const width = img.getWidth()
        const height = img.getHeight()
        const thumb = await img.clone().resize(200, Jimp.AUTO).quality(60).getBufferAsync(Jimp.MIME_JPEG)
        meta.width = width
        meta.height = height
        meta.jpegThumbnail = thumb.toString('base64')
      } catch (error) {
        // Sin thumbnail el mensaje igual es válido mientras tenga mimetype.
        console.error(chalk.bold.yellow('[IMG:meta]'), error.message)
      }
    }
    return meta
  })()

  imageMetaCache.set(buffer, promise)
  return promise
}

// Envía cualquier payload con un techo de tiempo. Un sendMessage colgado no
// debe bloquear la cola del chat ni dejar al usuario sin respuesta.
export async function sendRich(conn, chat, payload, { quoted, timeoutMs = IMAGE_SEND_TIMEOUT_MS, logTag = 'SEND' } = {}) {
  try {
    await withTimeout(
      conn.sendMessage(chat, payload, quoted ? { quoted } : {}),
      timeoutMs,
      `envío ${logTag}`,
    )
    return true
  } catch (error) {
    // Log completo: en producción (Railway) el message solo a veces no alcanza
    // para saber si fue descarga, subida o formato del payload.
    console.error(
      chalk.bold.red(`[${logTag}]`),
      error.message,
      error.data ? JSON.stringify(error.data) : '',
      error.stack?.split('\n').slice(1, 3).join(' | ') || '',
    )
    return false
  }
}

/**
 * Parche global: cualquier sendMessage con una imagen en Buffer recibe el
 * mimetype/thumbnail/dimensiones que el fork no genera sin sharp. Así se
 * arreglan también los plugins que no pasan por sendImageSafe (roleplay,
 * pinterest, welcome, viewonce, etc.). Es idempotente y respeta los campos
 * que el llamador ya haya puesto.
 */
export function patchConnectionMedia(conn) {
  if (!conn) return conn
  // Usa Symbol para evitar colisiones y detectar si ya está parcheado incluso
  // si el objeto conn se recrea o se envuelve en un proxy.
  const PATCH_KEY = Symbol.for('media.meta.patched')
  if (conn[PATCH_KEY]) return conn
  if (typeof conn.sendMessage !== 'function') return conn

  const originalSendMessage = conn.sendMessage.bind(conn)

  const patchedSendMessage = async (jid, content = {}, options = {}) => {
    try {
      if (content && content.image && (Buffer.isBuffer(content.image) || content.image instanceof Uint8Array)) {
        if (!Buffer.isBuffer(content.image)) content = { ...content, image: Buffer.from(content.image) }
        // Solo completamos si falta mimetype O thumbnail (WhatsApp requiere ambos)
        if (!content.mimetype || !content.jpegThumbnail) {
          const meta = await getImageMeta(content.image)
          content = { ...meta, ...content }
          console.error(chalk.bold.cyan('[IMG:patch]'), 'completado mimetype/thumbnail', {
            mimetype: content.mimetype,
            thumbBytes: content.jpegThumbnail?.length || 0,
            w: content.width,
            h: content.height,
          })
        }
      }
    } catch (error) {
      console.error(chalk.bold.red('[IMG:patch:error]'), error.message)
    }
    return originalSendMessage(jid, content, options)
  }

  conn.sendMessage = patchedSendMessage
  conn[PATCH_KEY] = true
  return conn
}

/**
 * Envía una imagen con caption y, si algo falla (descarga, formato o envío),
 * cae a un mensaje de texto con el mismo caption. Nunca lanza.
 * Devuelve { sent, image }: sent indica si algo llegó a enviarse, image si fue
 * la imagen (false = se usó el texto de respaldo).
 */
export async function sendImageSafe(conn, chat, {
  buffer = null,
  url = null,
  caption = '',
  quoted = null,
  extra = {},
  imageExtra = {},
  textExtra = {},
  timeoutMs = IMAGE_SEND_TIMEOUT_MS,
  logTag = 'IMG',
} = {}) {
  let image = buffer
  if (!image && url) image = await fetchImageBuffer(url)

  if (image && looksLikeImage(image)) {
    const meta = await getImageMeta(image)
    // Si el caption supera el tope de WhatsApp, la foto va sin caption y el
    // texto completo va en el mensaje siguiente: así no se pierde contenido
    // ni se arriesga que el mensaje entero desaparezca.
    const captionFits = caption.length <= MAX_IMAGE_CAPTION

    const enviado = await sendRich(
      conn,
      chat,
      { image, ...meta, caption: captionFits ? caption : '', ...extra, ...imageExtra },
      { quoted, timeoutMs, logTag },
    )
    if (enviado) {
      if (captionFits) return { sent: true, image: true, captionSplit: false }
      const textoEnviado = await sendRich(
        conn,
        chat,
        { text: caption, ...extra, ...textExtra },
        { quoted, timeoutMs, logTag: `${logTag}:caption` },
      )
      return { sent: textoEnviado, image: true, captionSplit: true }
    }
  } else if (image) {
    console.error(chalk.bold.yellow(`[${logTag}]`), 'la descarga no parece una imagen válida; se usará texto.')
  }

  const enviado = await sendRich(
    conn,
    chat,
    { text: caption, ...extra, ...textExtra },
    { quoted, timeoutMs, logTag: `${logTag}:texto` },
  )
  return { sent: enviado, image: false }
}
