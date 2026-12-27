/*
  ERINE-AI • ELYRINE
  Owner command to switch between PUBLIC and PRIVATE (self) mode.
  In PRIVATE mode, bot stays completely silent to everyone except owner/self.
*/

import { isBotPublic, setBotPublic, getBotModeLabel } from '../../lib/mode.js'

const handler = async (m, { conn, command, args, usedPrefix }) => {
  const cmd = String(command || '').toLowerCase()
  const arg = String(args[0] || '').toLowerCase()

  let target = null
  if (cmd === 'public') target = true
  else if (cmd === 'private' || cmd === 'self') target = false
  else if (cmd === 'mode') {
    if (arg === 'public' || arg === 'on') target = true
    else if (arg === 'private' || arg === 'self' || arg === 'off') target = false
  }

  if (target === null) {
    const current = getBotModeLabel(conn)
    return m.reply(
      `*MODE BOT SAAT INI:* ${current}\n\n` +
      `• *${usedPrefix}public* — Semua orang bisa pakai bot langsung (tanpa daftar)\n` +
      `• *${usedPrefix}private* / *${usedPrefix}self* — Bot diam total untuk selain owner (di grup maupun chat pribadi)\n` +
      `• *${usedPrefix}mode public* / *${usedPrefix}mode private*`
    )
  }

  const prev = isBotPublic(conn)
  setBotPublic(conn, target)
  const label = target ? 'PUBLIC' : 'PRIVATE'

  if (prev === target) {
    return m.reply(`ℹ️ Bot sudah berada di mode *${label}*.`)
  }

  if (target) {
    return m.reply(
      `✅ Mode bot diubah ke *PUBLIC*.\n` +
      `Semua pengguna bisa langsung memakai fitur bot tanpa registrasi.`
    )
  }
  return m.reply(
    `🔒 Mode bot diubah ke *PRIVATE*.\n` +
    `Bot akan diam total (tanpa respon apa pun) untuk semua orang selain owner, baik di grup maupun chat pribadi.`
  )
}

handler.help = ['mode', 'public', 'private', 'self']
handler.tags = ['owner']
handler.command = /^(mode|public|private|self)$/i
handler.owner = true

export default handler
