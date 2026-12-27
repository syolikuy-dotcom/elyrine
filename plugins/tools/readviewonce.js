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

import { downloadContentFromMessage, downloadMediaMessage } from 'elyrine-baileys'

const WRAP = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage']
const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' }
const cache = new Map()
const CACHE_MAX = 300
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function unwrap(msg) {
    let cur = msg
    for (let i = 0; i < 6 && cur; i++) {
        const k = WRAP.find(w => cur[w]?.message)
        if (!k) break
        cur = cur[k].message
    }
    return cur
}

function mediaOf(msg) {
    const c = unwrap(msg)
    if (!c) return null
    const key = Object.keys(c).find(k => MEDIA[k])
    return key ? { type: MEDIA[key], rawKey: key, node: c[key] } : null
}

function isViewOnce(msg, found) {
    let cur = msg
    for (let i = 0; i < 6 && cur; i++) {
        if (cur.viewOnceMessage || cur.viewOnceMessageV2 || cur.viewOnceMessageV2Extension) return true
        const k = WRAP.find(w => cur[w]?.message)
        if (!k) break
        cur = cur[k].message
    }
    return found?.node?.viewOnce === true
}

const hasPayload = node => !!(node?.mediaKey && (node.directPath || node.url))

async function download(node, type, rawKey, key, conn) {
    try {
        const stream = await downloadContentFromMessage(node, type)
        const chunks = []
        for await (const c of stream) chunks.push(c)
        const buf = Buffer.concat(chunks)
        if (buf.length) return buf
    } catch { }
    if (typeof downloadMediaMessage === 'function' && rawKey) {
        try {
            const buf = await downloadMediaMessage(
                { key: key || {}, message: { [rawKey]: node } },
                'buffer',
                {},
                { reuploadRequest: conn?.updateMediaMessage }
            )
            if (buf?.length) return buf
        } catch { }
    }
    return null
}

function findBestMedia(conn, stanzaId, ctx, quotedObjMsg) {
    const sources = [
        stanzaId ? cache.get(stanzaId)?.message : null,
        stanzaId ? global.mediaCache?.get(stanzaId)?.message : null,
        ctx?.quotedMessage,
        stanzaId ? conn.loadMessage?.(stanzaId)?.message : null,
        quotedObjMsg
    ]
    let found = null
    for (const src of sources) {
        const f = mediaOf(src)
        if (!f) continue
        if (!found || (!hasPayload(found.node) && hasPayload(f.node))) found = f
        if (hasPayload(found.node)) break
    }
    return found
}

let handler = async (m, { conn }) => {
    const ctx = m.msg?.contextInfo || m.quoted?.contextInfo || {}
    const stanzaId = ctx.stanzaId || m.quoted?.id
    if (!stanzaId && !m.quoted) return m.reply('Reply foto/video/audio sekali lihat yang ingin dibuka.')

    const quotedObjMsg = await Promise.resolve(m.getQuotedObj?.()).then(v => v?.message).catch(() => null)
    let found = findBestMedia(conn, stanzaId, ctx, quotedObjMsg)
    if (!found) return m.reply('Pesan yang di-reply bukan media (foto/video/audio).')

    const msgKey = {
        remoteJid: m.chat,
        id: stanzaId,
        fromMe: !!m.quoted?.fromMe,
        ...(m.isGroup ? { participant: m.quoted?.sender || ctx.participant } : {})
    }

    // If mediaKey/url is missing, ask the primary phone to resend the view-once placeholder via PDO
    if (!hasPayload(found.node) && stanzaId && typeof conn.requestPlaceholderResend === 'function') {
        try {
            await conn.requestPlaceholderResend(msgKey)
            for (let i = 0; i < 15 && !hasPayload(found?.node); i++) {
                await sleep(1000)
                const refreshed = findBestMedia(conn, stanzaId, ctx, null)
                if (refreshed && hasPayload(refreshed.node)) {
                    found = refreshed
                    break
                }
            }
        } catch { }
    }

    let buffer = null
    if (hasPayload(found.node)) {
        buffer = await download(found.node, found.type, found.rawKey, msgKey, conn)
    }
    if (!buffer?.length && hasPayload(found.node)) {
        try { buffer = await m.quoted.download() } catch { buffer = null }
    }
    if (!buffer?.length) {
        const platform = conn.authState?.creds?.platform || 'tidak diketahui'
        const dipakai = global.__waBrowserUsed ? global.__waBrowserUsed.join(' / ') : 'tidak diketahui'
        const info = `\n\nInfo sesi:\n♡ Browser di config : ${dipakai}\n♡ Platform tertaut   : ${platform}\n♡ Placeholder resend : aktif (viewOnce.placeholderResend + spoofAndroid)`
        if (!hasPayload(found.node)) {
            return m.reply('Media tidak bisa diambil: WhatsApp tetap tidak mengirim isi media sekali lihat ke perangkat tertaut (mediaKey/url kosong setelah diminta resend).\n\n' +
                'Catatan:\n' +
                '1. Pastikan HP utama aktif/online saat media dikirim & saat menjalankan .rvo.\n' +
                '2. Jika baru diubah, restart bot (dan pairing ulang jika ingin spoofAndroid ikut berlaku penuh pada sesi baru).\n' +
                '3. Pembatasan WhatsApp: tidak semua media sekali lihat selalu diizinkan masuk ke perangkat tertaut.' + info)
        }
        return m.reply('Media tidak bisa diunduh walau datanya ada (kemungkinan sudah kedaluwarsa atau koneksi bermasalah). Coba kirim ulang media sekali lihatnya.' + info)
    }

    const caption = found.node.caption || ''
    const payload = found.type === 'audio'
        ? { audio: buffer, mimetype: found.node.mimetype || 'audio/ogg; codecs=opus', ptt: !!found.node.ptt }
        : { [found.type]: buffer, caption, mimetype: found.node.mimetype }
    return conn.sendMessage(m.chat, payload, { quoted: m })
}

handler.before = async function (m) {
    try {
        const found = mediaOf(m.message)
        if (found && isViewOnce(m.message, found) && hasPayload(found.node) && m.id) {
            cache.set(m.id, { message: m.message })
            if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
        }
    } catch { }
    return false
}

handler.help = ['rvo']
handler.tags = ['tools']
handler.command = ['rvo', 'readviewonce', 'read', 'readvo']

export default handler
