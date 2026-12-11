import path from 'path'

// En Railway, el volumen es el único almacenamiento que sobrevive a los
// redespliegues. Detectar automáticamente el mount point del volumen.
// Railway suele montar el volumen en /data o en RAILWAY_VOLUME_MOUNT_PATH.
function getVolumePath() {
  // 1. Variable explícita (prioridad máxima)
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim()) {
    return process.env.RAILWAY_VOLUME_MOUNT_PATH.trim()
  }
  // 2. Detectar Railway por variable de entorno y usar /data (estándar de Railway)
  if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID) {
    return '/data'
  }
  // 3. Local: carpeta del proyecto
  return null
}

const volumePath = getVolumePath()

export const SESSION_PATH = volumePath
  ? path.join(volumePath, 'sessions', 'main')
  : path.resolve('./sessions/main')

export const DATABASE_DIR = volumePath
  ? path.join(volumePath, 'database')
  : path.resolve('./lib/database/data')
