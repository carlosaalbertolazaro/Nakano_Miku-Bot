const handler = async (m, { conn, usedPrefix, command }) => {
  const code = await conn.groupInviteCode(m.chat)
  m.reply(`*『 🔗 』LINK DEL GRUPO.*\n▢ https://chat.whatsapp.com/${code}`)
}

handler.help = ['link']
handler.desc = 'Obtener el link de invitación del grupo.'
handler.tags = ['group']
// `invitar` pertenece a grupo-add.js (agregar a alguien por número); acá se
// evita el choque de comandos usando solo alias de enlace.
handler.command = ['link', 'enlace', 'linkgrupo', 'invite']
handler.groupOnly = true
handler.adminOnly = true
handler.noRegister = true

export default handler
