/*
  ERINE-AI • ELYRINE
  WhatsApp Bot Multi-Device · Node.js ESM

  Developer   Arman Maulana (Lynx decode)
  Versi       2.3.7
  Lisensi     ELYRINE Source-Available Non-Commercial v1.0
  Copyright   © 2026 Arman Maulana

  Didirikan di atas Elyra Labs & ekosistemnya.
  Komunitas   General District (induk) · INF Project · Elyra Labs
  Engine      elyrine-baileys, fork Baileys yang dikustom
              sesuai kebutuhan bot ini.

  Dilarang menjual, menyewakan, atau merebrand tanpa
  izin tertulis dari developer. Jangan hapus kredit ini.
*/

import { format } from 'util'
import { fileURLToPath } from 'url'
import path from 'path'
import { unwatchFile, watchFile, readFileSync } from 'fs'
import chalk from './lib/chalk.js'
import fetch from 'node-fetch'

import { smsg, uploadPomf, printLog } from './lib/function.js'
import { canNoPrefix, commandCandidates, splitCommand, acceptsCommand } from './lib/prefix.js'
import { describeError, isNetworkError } from './lib/http.js'
import { errorText, limitText } from './lib/respon.js'
import { getTier, quotaOf, isLimitEnabled, isVipActive, isPremiumActive, getLimitCfg, nextResetAt, formatCountdown } from './lib/limit.js'
import { isChannelJid, isManagedChannel } from './lib/channel.js'
import { extractButtonId } from './lib/buttonresponse.js'
import { isBotPublic, ensureBotSettings } from './lib/mode.js'
import { getIndex, computeMatch, fastMatchList } from './lib/pluginindex.js'

const isNumber = x => typeof x === 'number' && !isNaN(x)
const delay = ms => isNumber(ms) && new Promise(resolve => setTimeout(resolve, ms))
const str2Regex = str => str.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&')
const PLUGIN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), './plugins')
const isNokosAllowed = plugin => plugin?.nokosAllowed === true || (Array.isArray(plugin?.tags) && plugin.tags.some(t => String(t).toLowerCase() === 'store'))
const SILENT_WHEN_NOPREFIX = new Set(['owner', 'rowner', 'group', 'private', 'admin', 'botAdmin'])

const _notified = new Map()
async function notifyDev(m, text, key) {
    const now = Date.now()
    if (key) {
        if (now - (_notified.get(key) || 0) < 60_000) return
        _notified.set(key, now)
        if (_notified.size > 200) for (const [k, t] of _notified) if (now - t > 60_000) _notified.delete(k)
    }
    for (const [number, , isDeveloper] of global.owner || []) {
        if (!isDeveloper || !number) continue
        await m.reply(text, String(number).replace(/\D/g, '') + '@s.whatsapp.net').catch(() => { })
    }
}
const hideKeys = text => {
    for (const key of Object.values(global.APIKeys || {})) if (key) text = text.split(key).join('#HIDDEN#')
    return text
}

const _gv = new WeakMap()
function groupView(conn, raw) {
    if (!Array.isArray(raw) || !raw.length) return { participants: [], map: new Map() }
    const now = Date.now()
    const c = _gv.get(raw)
    if (c && now - c.at < 15_000 && c.len === raw.length) return c
    const participants = conn.identity.normalizeParticipants(raw)
    const map = new Map()
    for (const u of participants) {
        if (!u || typeof u !== 'object') continue
        const jid = conn.getJid(String(u.id || u.jid || '').decodeJid())
        const pn = u.phoneNumber ? (String(u.phoneNumber).replace(/[^0-9]/g, '') + '@s.whatsapp.net') : null
        if (jid && !map.has(jid)) map.set(jid, u)
        if (pn && !map.has(pn)) map.set(pn, u)
    }
    const v = { at: now, len: raw.length, participants, map }
    _gv.set(raw, v)
    return v
}

export async function handler(chatUpdate) {
    if (!chatUpdate) return
    this.pushMessage(chatUpdate.messages).catch(console.error)
    let m = chatUpdate.messages[chatUpdate.messages.length - 1]
    if (!m) return
    if (global.db.data == null)
        await global.loadDatabase()
    let silent = false
    try {
        m = smsg(this, m) || m
        if (!m) { silent = true; return }
        m.t0 = Date.now()
        await this.identity.resolveMessage(m)
        m.exp = 0
        m.limit = 0
        if (isChannelJid(m.chat)) {
            if (!m.fromMe && !(await isManagedChannel(this, m.chat))) { silent = true; return }
        } else if (m.sender.endsWith('@broadcast') || m.sender.endsWith('@newsletter') || m.sender.endsWith('@g.us')) {
            silent = true
            return
        }

        const botJidRaw = conn.decodeJid(this.user?.id || global.conn?.user?.id || '')
        const ownerNumbers = [botJidRaw, ...(global.owner || []).map(([number]) => number)]
            .map(v => String(v || '').replace(/[^0-9]/g, '') + '@s.whatsapp.net')
            .filter(v => v !== '@s.whatsapp.net')
        const isROwner = ownerNumbers.includes(m.sender)
        const isOwner = isROwner || m.fromMe

        ensureBotSettings(this)
        const isPublic = isBotPublic(this)
        if (!isPublic && !isOwner) {
            silent = true
            return
        }
        if (m.isBaileys) {
            silent = true
            return
        }

        let chat = global.db.data.chats[m.chat]
        try {
            let user = global.db.data.users[m.sender]
            if (!user || typeof user !== 'object') {
                user = global.db.data.users[m.sender] = {
                    registered: true,
                    role: 'Free user',
                    exp: 0,
                    limit: quotaOf('free'),
                    afk: -1,
                    afkReason: '',
                    banned: false,
                }
            } else {
                if (!('registered' in user)) user.registered = true
                if (!isNumber(user.exp)) user.exp = 0
                if (!isNumber(user.limit)) user.limit = quotaOf('free')
                if (!isNumber(user.afk)) user.afk = -1
                if (!('afkReason' in user)) user.afkReason = ''
                if (!('banned' in user)) user.banned = false
            }
            chat = global.db.data.chats[m.chat]
            if (m.isGroup) {
                if (!chat || typeof chat !== 'object') {
                    chat = global.db.data.chats[m.chat] = {
                        isBanned: false,
                        delete: true,
                        antiLink: false,
                        viewonce: false,
                        simi: false,
                        expired: 0,
                        autoSticker: false,
                        premium: false,
                        premiumTime: false,
                        premnsfw: false,
                        disableLimit: false,
                    }
                } else {
                    if (!('isBanned' in chat)) chat.isBanned = false
                    if (!('delete' in chat)) chat.delete = false
                    if (!('antiLink' in chat)) chat.antiLink = false
                    if (!('viewonce' in chat)) chat.viewonce = false
                    if (!('antiToxic' in chat)) chat.antiToxic = false
                    if (!('simi' in chat)) chat.simi = false
                    if (!('autoSticker' in chat)) chat.autoSticker = false
                    if (!('premium' in chat)) chat.premium = false
                    if (!('premiumTime' in chat)) chat.premiumTime = false
                    if (!('premnsfw' in chat)) chat.premnsfw = false
                    if (!('disableLimit' in chat)) chat.disableLimit = false
                    if (!isNumber(chat.expired)) chat.expired = 0
                }
            }
        } catch (e) {
            console.error(e)
        }
        if (opts['pconly'] && m.chat.endsWith('g.us')) { silent = true; return }
        if (opts['gconly'] && !m.chat.endsWith('g.us') && !isChannelJid(m.chat)) { silent = true; return }
        if (typeof m.text !== 'string') m.text = ''
        if (!m.text) {
            const btnId = extractButtonId(m.message)
            if (btnId) {
                m.text = btnId
                m.isBypassed = true
                m.isButtonResponse = true
            }
        }
        const _dbu = global.db.data.users[m.sender]
        const isPrems = isROwner || isPremiumActive(_dbu) || isVipActive(_dbu)
        m.exp += Math.ceil(Math.random() * 10)

        let usedPrefix
        let _user = global.db.data && global.db.data.users && global.db.data.users[m.sender]
        let groupMetadata = {}
        if (m.isGroup) {
            groupMetadata = (conn.chats[m.chat] || {}).metadata
            if (!groupMetadata) {
                groupMetadata = await this.groupMetadata(m.chat).catch(_ => null)
                if (groupMetadata) {
                    const c = conn.chats[m.chat] || (conn.chats[m.chat] = { id: m.chat })
                    c.metadata = groupMetadata
                    c.subject = groupMetadata.subject || c.subject
                }
            }
            groupMetadata = groupMetadata || {}
        }
        this.identity.learnGroup(groupMetadata)
        const gv = groupView(this, m.isGroup ? groupMetadata.participants : [])
        const participants = gv.participants
        const user = (m.isGroup ? gv.map.get(m.sender) : {}) || {}
        const bot = (m.isGroup ? gv.map.get(this.user.jid) : {}) || {}
        const isRAdmin = user?.admin == 'superadmin' || false
        const isAdmin = isRAdmin || user?.admin == 'admin' || false
        const isBotAdmin = bot?.admin || false

        const ___dirname = PLUGIN_DIR
        const noPrefixOk = !conn.prefix && canNoPrefix(isOwner)
        const restrictOn = !!opts['restrict']
        const idx = getIndex()
        let defCache = null
        const defaults = () => {
            const t = m.text
            if (defCache && defCache.t === t) return defCache
            const match = computeMatch(conn.prefix ? conn.prefix : global.prefix, t)
            const cands = commandCandidates(t, (match[0] || '')[0], noPrefixOk && !!t)
            const parsed = cands.map(c => ({ ...c, ...splitCommand(c.body) }))
            return (defCache = { t, match, fast: fastMatchList(idx, parsed) })
        }
        const visits = function* () {
            const always = idx.always
            let ai = 0, last = -1
            for (;;) {
                const a = always[ai]
                let f = null
                if (idx.hasFast) for (const x of defaults().fast) if (x.e.i > last) { f = x; break }
                if (!a && !f) return
                if (a && (!f || a.i < f.e.i)) { ai++; last = a.i; yield { e: a } }
                else { last = f.e.i; yield { e: f.e, fast: f } }
            }
        }
        for (const { e, fast } of visits()) {
            const name = e.name
            const plugin = e.plugin
            if (!plugin || plugin.disabled)
                continue
            const __filename = e.file || (e.file = path.join(___dirname, name))
            let match, picked = null
            if (!fast) {
                if (typeof plugin.all === 'function') {
                    try {
                        await plugin.all.call(this, m, {
                            chatUpdate,
                            __dirname: ___dirname,
                            __filename
                        })
                    } catch (e) {
                        console.error(isNetworkError(e) ? `[${name}] ${describeError(e)}` : e)
                        if (!isNetworkError(e))
                            await notifyDev(m, `*Plugin:* ${name}\n*Sender:* ${m.sender}\n*Chat:* ${m.chat}\n*Command:* ${m.text}\n\n\`\`\`${hideKeys(format(e))}\`\`\``.trim(), 'all:' + name + ':' + (e?.message || ''))
                    }
                }
                if (!restrictOn && plugin.tags && plugin.tags.includes('admin'))
                    continue
                let _prefix = plugin.customPrefix ? plugin.customPrefix : conn.prefix ? conn.prefix : global.prefix
                match = computeMatch(_prefix, m.text)
                if (typeof plugin.before === 'function') {
                    if (await plugin.before.call(this, m, {
                        match,
                        conn: this,
                        participants,
                        groupMetadata,
                        user,
                        bot,
                        isROwner,
                        isOwner,
                        isRAdmin,
                        isAdmin,
                        isBotAdmin,
                        isPrems,
                        chatUpdate,
                        __dirname: ___dirname,
                        __filename
                    }))
                        continue
                }
                if (typeof plugin !== 'function')
                    continue
                const allowNoPrefix = noPrefixOk && !plugin.customPrefix && !!m.text
                for (const cand of commandCandidates(m.text, (match[0] || '')[0], allowNoPrefix)) {
                    const parsed = splitCommand(cand.body)
                    if (acceptsCommand(plugin, parsed.command)) { picked = { ...cand, ...parsed }; break }
                }
            } else {
                if (!restrictOn && plugin.tags && plugin.tags.includes('admin'))
                    continue
                match = defaults().match
                picked = { ...fast.p }
            }
            if (!picked)
                continue
            const { viaNoPrefix, body: noPrefix, command, args, _args, text } = picked
            usedPrefix = picked.usedPrefix
            const fail = (type, ...rest) => {
                if (viaNoPrefix && SILENT_WHEN_NOPREFIX.has(type)) return
                return (plugin.fail || global.dfail)(type, ...rest)
            }
            {
                if (m.isGroup && global.db.data.chats[m.chat]?.nokosOnly && !isNokosAllowed(plugin)) continue
                m.plugin = name
                m.cmdName = command
                if (m.chat in global.db.data.chats || m.sender in global.db.data.users) {
                    let _chat = global.db.data.chats[m.chat]
                    let _dbUser = global.db.data.users[m.sender]
                    if (!['owner/unbanchat.js', 'owner/exec.js', 'owner/exec2.js'].includes(name) && _chat?.isBanned)
                        return
                    if (name != 'owner/unbanuser.js' && _dbUser?.banned)
                        return
                }
                if (plugin.rowner && plugin.owner && !(isROwner || isOwner)) {
                    fail('owner', m, this)
                    continue
                }
                if (plugin.rowner && !isROwner) {
                    fail('rowner', m, this)
                    continue
                }
                if (plugin.owner && !isOwner) {
                    fail('owner', m, this)
                    continue
                }
                if (plugin.premium && !isPrems) {
                    fail('premium', m, this)
                    continue
                }
                if (plugin.group && !m.isGroup) {
                    fail('group', m, this)
                    continue
                } else if (plugin.botAdmin && !isBotAdmin) {
                    fail('botAdmin', m, this)
                    continue
                } else if (plugin.admin && !isAdmin) {
                    fail('admin', m, this)
                    continue
                }
                if (plugin.private && m.isGroup) {
                    fail('private', m, this)
                    continue
                }
                m.isCommand = true
                let xp = 'exp' in plugin ? parseInt(plugin.exp) : 17
                if (xp > 200)
                    console.log("ngecit -_-");
                else
                    m.exp += xp
                const isGroupLimitDisabled = m.isGroup && chat && chat.disableLimit
                const limitUnlimited = !isLimitEnabled() || isOwner || isGroupLimitDisabled
                const requiredLimit = !limitUnlimited
                    ? (plugin.limit === true ? 1 : Number(plugin.limit) || 0)
                    : 0
                if (requiredLimit > 0) {
                    const currentLimit = Number(global.db.data.users[m.sender].limit || 0)
                    if (currentLimit < requiredLimit) {
                        const tier = getTier(global.db.data.users[m.sender], m.sender)
                        this.reply(m.chat, limitText({ limit: currentLimit, quota: quotaOf(tier), reset: formatCountdown(nextResetAt() - Date.now()) }), m)
                        continue
                    }
                }
                if (plugin.level > _user.level) {
                    this.reply(m.chat, `[💬] Diperlukan level ${plugin.level} untuk menggunakan perintah ini\n*Level mu:* ${_user.level} 📊`, m)
                    continue
                }
                let extra = {
                    match,
                    usedPrefix,
                    noPrefix,
                    _args,
                    args,
                    command,
                    text,
                    conn: this,
                    participants,
                    groupMetadata,
                    user,
                    bot,
                    isROwner,
                    isOwner,
                    isRAdmin,
                    isAdmin,
                    isBotAdmin,
                    isPrems,
                    chatUpdate,
                    __dirname: ___dirname,
                    __filename
                }
                global.__inflight = (global.__inflight || 0) + 1
                try {
                    m.startedAt = Date.now()
                    if (plugin.wait) m.wait().catch(() => { })
                    await plugin.call(this, m, extra)
                    if (!limitUnlimited) {
                        const cost = plugin.limit === true ? 1 : Number(plugin.limit) || 0
                        m.limit = Number(m.limit) || cost
                    }
                } catch (e) {
                    m.error = e
                    const net = isNetworkError(e)
                    console.error(net ? `[${m.plugin}] ${describeError(e)}` : e)
                    if (e) {
                        const text = hideKeys(net ? describeError(e) : format(e))
                        if (e.name && !net)
                            await notifyDev(m, `*🗂️ Plugin:* ${m.plugin}\n*👤 Sender:* ${m.sender}\n*💬 Chat:* ${m.chat}\n*💻 Command:* ${usedPrefix}${command} ${args.join(' ')}\n📄 *Error Logs:*\n\n\`\`\`${text}\`\`\``.trim(), 'cmd:' + m.plugin + ':' + (e.message || ''))
                        m.reply(typeof e === 'string' ? text : errorText(net ? text : hideKeys(e.message || e.error || text), m.plugin))
                    }
                } finally {
                    global.__inflight = Math.max(0, (global.__inflight || 1) - 1)
                    if (typeof plugin.after === 'function') {
                        try {
                            await plugin.after.call(this, m, extra)
                        } catch (e) {
                            console.error(e)
                        }
                    }
                    if (m.limit)
                        m.reply(+m.limit + ' Limit kamu terpakai ✔️')
                }
                break
            }
        }
    } catch (e) {
        console.error(e)
    } finally {
        if (silent) return
        let user, stats = global.db.data.stats
        if (m) {
            if (m.sender && (user = global.db.data.users[m.sender])) {
                user.exp += Number(m.exp) || 0
                user.limit -= Number(m.limit) || 0
                if (user.limit < 0) user.limit = 0
            }
            let stat
            if (m.plugin) {
                let now = Date.now()
                if (m.plugin in stats) {
                    stat = stats[m.plugin]
                    if (!isNumber(stat.total)) stat.total = 1
                    if (!isNumber(stat.success)) stat.success = m.error != null ? 0 : 1
                    if (!isNumber(stat.last)) stat.last = now
                    if (!isNumber(stat.lastSuccess)) stat.lastSuccess = m.error != null ? 0 : now
                    stat.total += 1
                    stat.last = now
                    if (m.error == null) {
                        stat.success += 1
                        stat.lastSuccess = now
                    }
                } else
                    stat = stats[m.plugin] = {
                        total: 1,
                        success: m.error != null ? 0 : 1,
                        last: now,
                        lastSuccess: m.error != null ? 0 : now
                    }
            }
        }
        try {
            printLog(m, this).catch(e => console.log(e?.message || e))
        } catch (e) {
            console.log(m, m.quoted, e)
        }
        if (m?.key && global.db.data.settings[this.user.jid]?.autoread)
            conn.readMessages([m.key]).catch(() => { })
    }
}
export async function participantsUpdate() {
    return
}

export async function groupsUpdate() {
    return
}

export async function deleteUpdate(message) {
    try {
        if (!isBotPublic(this)) return
        const { fromMe, id, participant } = message
        if (fromMe) return

        const msgId = message.remoteJid;
        if (!msgId || !msgId.endsWith('@g.us')) return

        const chatJid = this.decodeJid(msgId);
        const chat = global.db.data.chats[chatJid] || global.db.data.chats[msgId] || {}

        if (typeof chat.delete === 'undefined' ? true : chat.delete) return

        const msg = this.serializeM(this.loadMessage(id))
        if (!msg) return

        const sender = this.getJid(msg.sender || participant)

        this.reply(msg.chat, `
Terdeteksi @${sender.split`@`[0]} telah menghapus pesan. 
Untuk mematikan fitur ini, ketik
*.disable delete*
          
Untuk menghapus pesan yang dikirim oleh Bot, reply pesan dengan perintah
*.delete*`, msg)
        this.copyNForward(msg.chat, msg).catch(e => console.error(e))
    } catch (e) {
        console.error(e)
    }
}

export async function callUpdate(calls) {
    const on = global.db.data?.settings?.[this.user?.jid]?.anticall
    if (!on) return
    for (const c of [].concat(calls || [])) {
        if (c.status === 'offer' || c.status === 'ringing') {
            await this.rejectCall(c.id, c.from).catch(console.error)
            console.log('Panggilan ditolak dari', c.from)
        }
    }
}

global.dfail = (type, m, conn) => {
    let msg = {
        rowner: '*ONLY DEVELOPER* • CMD INI HANYA UNTUK DEVELOPER BOT',
        owner: '*ONLY OWNER* • CMD INI HANYA UNTUK OWNER BOT',
        premium: '*ONLY PREMIUM* • CMD INI HANYA UNTUK PREMIUM USER',
        group: '*GROUP CHAT* • CMD INI HANYA BISA DIPAKAI DI DALAM GROUP',
        private: '*PRIVATE CHAT* • CMD INI HANYA BISA DIPAKAI DI PRIVATE CHAT',
        admin: '*ONLY ADMIN* • CMD INI HANYA UNTUK ADMIN GROUP',
        botAdmin: '*ONLY BOT ADMIN* • CMD INI HANYA BISA DIGUNAKAN KETIKA BOT MENJADI ADMIN',
        restrict: '*RESTRICT* • RESTRICT BELUM DINYALAKAN DICHAAT INI',
    }[type]
    if (msg) return conn.reply(m.chat, msg, m)
}

let file = global.__filename(import.meta.url, true)
watchFile(file, async () => {
    unwatchFile(file)
    console.log(chalk.redBright("Update 'handler.js'"))
    if (global.reloadHandler) console.log(await global.reloadHandler())
})