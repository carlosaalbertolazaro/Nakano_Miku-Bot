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
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return Buffer.from(await res.arrayBuffer())
  } catch {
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
    console.error(chalk.bold.red(`[${logTag}]`), error.message)
    return false
  }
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
    const enviado = await sendRich(
      conn,
      chat,
      { image, caption, ...extra, ...imageExtra },
      { quoted, timeoutMs, logTag },
    )
    if (enviado) return { sent: true, image: true }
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
