// Cliente de Akinator.
//
// El sitio cambió su protección: el cliente viejo (fetch directo + parseo del
// HTML) empezó a recibir 403 de Cloudflare desde el hosting y ni siquiera
// podía abrir la partida. `akinator-client` reproduce el flujo real del
// navegador (start/answer/back) y sí pasa esa protección en los endpoints de
// juego. `continue()` (reintentar tras un fallo) queda afuera a propósito:
// ese endpoint necesita un proxy/ScraperAPI de pago, y en el bot un fallo se
// maneja empezando una partida nueva.
import { AkinatorClient } from 'akinator-client'
import { withTimeout } from './sendImageSafe.js'

export const THEMES = { Character: 1, Animals: 14, Objects: 2 }
export const ANSWERS = { Yes: 0, No: 1, IDontKnow: 2, Probably: 3, ProbablyNot: 4 }

const REQUEST_TIMEOUT_MS = 30_000

function mapProposition(win) {
  if (!win) return null
  return {
    id: win.propositionId,
    name: win.name,
    description: win.description,
    photo: win.pictureUrl,
    pseudo: win.submittedBy,
  }
}

class AkinatorSession {
  #client
  #proposition

  constructor(client) {
    this.#client = client
    this.#proposition = null
  }

  getQuestion() { return this.#client.question || '' }
  getStep() { return Number(this.#client.step) || 0 }
  getProgression() { return Number(this.#client.progression) || 0 }
  isWon() { return !!this.#client.won }
  isKo() { return !!this.#client.ko }
  getProposition() { return this.#proposition }

  #snapshot() {
    return {
      step: this.getStep(),
      progression: this.getProgression(),
      question: this.getQuestion(),
      won: !!this.#client.won,
      ko: !!this.#client.ko,
      proposition: this.#proposition,
    }
  }

  async answer(answer) {
    if (this.#client.won) throw new Error('La sesión ya terminó con una proposición')
    await withTimeout(this.#client.answer(answer), REQUEST_TIMEOUT_MS, 'respuesta de Akinator')
    if (this.#client.won) this.#proposition = mapProposition(this.#client.winResult)
    return this.#snapshot()
  }

  async back() {
    await withTimeout(this.#client.back(), REQUEST_TIMEOUT_MS, 'volver atrás en Akinator')
    this.#proposition = null
    return this.#snapshot()
  }
}

export async function akinator(lang = 'es', theme = THEMES.Character) {
  // El sitio en español no tiene el tema "Objetos". En vez de romper, ese
  // tema se juega en inglés (el resto sigue en español).
  const language = lang === 'es' && theme === THEMES.Objects ? 'en' : lang

  const client = new AkinatorClient({ language, theme, retries: 2, childMode: false })

  try {
    await withTimeout(client.start(), REQUEST_TIMEOUT_MS, 'inicio de Akinator')
  } catch (error) {
    throw new Error(`No se pudo iniciar Akinator: ${error.message}`)
  }

  return new AkinatorSession(client)
}
