/*
  ERINE-AI • ELYRINE
  Single source of truth for bot public/private (self) mode.
  Default is PRIVATE (false) for safety on accounts with important groups.
*/

export function resolveBotJid(connOrJid) {
  if (!connOrJid) return global.conn?.user?.jid || ''
  if (typeof connOrJid === 'string') return connOrJid
  const raw = connOrJid.user?.jid || connOrJid.user?.id || global.conn?.user?.jid || global.conn?.user?.id || ''
  if (typeof connOrJid.decodeJid === 'function' && raw) {
    try { return connOrJid.decodeJid(raw) } catch { }
  }
  return String(raw || '')
}

export function ensureBotSettings(connOrJid) {
  if (!global.db?.data) return null
  if (!global.db.data.settings || typeof global.db.data.settings !== 'object') {
    global.db.data.settings = {}
  }
  const jid = resolveBotJid(connOrJid)
  if (!jid) return null
  const existing = global.db.data.settings[jid]
  if (!existing || typeof existing !== 'object') {
    global.db.data.settings[jid] = {
      public: false,
      autoread: false,
      anticall: true,
      restrict: false
    }
  } else {
    if (typeof existing.public !== 'boolean') existing.public = false
    if (typeof existing.autoread !== 'boolean') existing.autoread = false
    if (typeof existing.anticall !== 'boolean') existing.anticall = true
    if (typeof existing.restrict !== 'boolean') existing.restrict = false
  }
  return global.db.data.settings[jid]
}

export function isBotPublic(connOrJid) {
  if (global.opts?.self === true) return false
  const settings = ensureBotSettings(connOrJid)
  if (!settings) return false
  return settings.public === true
}

export function setBotPublic(connOrJid, isPublic) {
  const next = !!isPublic
  if (global.opts && typeof global.opts === 'object') {
    global.opts.self = !next
  }
  const settings = ensureBotSettings(connOrJid)
  if (settings) {
    settings.public = next
  }
  if (global.db?.write) {
    Promise.resolve(global.db.write()).catch(() => { })
  }
  return next
}

export function getBotModeLabel(connOrJid) {
  return isBotPublic(connOrJid) ? 'PUBLIC' : 'PRIVATE'
}
