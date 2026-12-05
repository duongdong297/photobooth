// Windows-only service adapter. The renderer never supplies a URL or capture path.
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const BASE = 'http://127.0.0.1:5513'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const request = async (query, timeout = 2000) => {
  const response = await fetch(BASE + query, { redirect: 'error', signal: AbortSignal.timeout(timeout) })
  if (!response.ok) throw new Error(`digiCamControl HTTP ${response.status}`)
  return response
}
const command = async params => {
  const text = (await (await request('/?' + new URLSearchParams(params))).text()).trim()
  if (text !== 'OK') throw new Error(`digiCamControl rejected the command: ${text.slice(0, 300)}`)
}
async function available() {
  try { await request('/session.json', 1000); return true } catch { return false }
}
function createDigiCamControl(frame, lost) {
  let on = false, stopped = false, busy = false, pending = null, failures = 0, timer = null
  const poll = async () => {
    if (!on || stopped || busy) return
    pending = (async () => {
      try {
        const image = Buffer.from(await (await request('/liveview.jpg')).arrayBuffer())
        if (image.length < 4 || image.length > 20 * 1024 * 1024 || image[0] !== 255 || image[1] !== 216 || image.at(-2) !== 255 || image.at(-1) !== 217) throw new Error('invalid live JPEG')
        failures = 0; if (on && !stopped && !busy) frame(image)
      } catch { if (++failures >= 10 && on && !stopped) { on = false; lost() } }
    })()
    await pending; pending = null
    if (on && !stopped && !busy) timer = setTimeout(poll, 100)
  }
  async function live(enable) {
    on = false; clearTimeout(timer); if (pending) await pending
    if (enable && !stopped) { await request('/?CMD=LiveViewWnd_Show'); await request('/?CMD=All_Minimize'); on = true; failures = 0; poll() }
    else if (!enable && !stopped) await request('/?CMD=LiveViewWnd_Hide')
  }
  async function capture(root) {
    if (busy) throw new Error('Camera is busy')
    busy = true
    const resume = on
    let step = 'pause live view', triggered = false
    try {
      await live(false)
      step = 'prepare capture folder'
      const dir = path.join(root, randomUUID()); await fs.mkdir(dir, { recursive: true })
      await command({ slc: 'set', param1: 'session.folder', param2: dir })
      // Never repeat this command, even when its HTTP response is lost.
      step = 'send capture'; triggered = true
      await command({ slc: 'capture', param1: '', param2: '' })
      step = 'receive JPEG'
      const end = Date.now() + 20000; let previous = '', seen = 0
      while (Date.now() < end) {
        const name = (await (await request('/?' + new URLSearchParams({ slc: 'get', param1: 'lastcaptured', param2: '' }))).text()).trim()
        if (name && name !== '-' && name !== '?' && path.basename(name) === name && !/[\\/:*?"<>|\x00-\x1f]/.test(name) && /\.jpe?g$/i.test(name)) {
          const file = path.join(dir, name)
          const stat = await fs.lstat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e })
          if (stat?.isFile() && !stat.isSymbolicLink()) {
            const key = `${name}:${stat.size}:${stat.mtimeMs}`; seen = key === previous ? seen + 1 : 0; previous = key
            if (seen >= 1 && stat.size >= 4) {
              const bytes = await fs.readFile(file)
              if (bytes.length === stat.size && bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217) return { file, workDir: dir }
            }
          }
        }
        await sleep(300)
      }
      throw new Error('Timed out waiting for a complete new JPEG; inspect digiCamControl before another shot')
    } catch (e) {
      throw new Error(`digiCamControl ${step}: ${e.message}.${triggered ? ' The shutter may have fired; check the camera and files before retrying.' : ' No shutter was sent.'}`)
    } finally { busy = false; if (resume && !stopped) await live(true).catch(() => {}) }
  }
  async function close() { await live(false); stopped = true }
  return { live, capture, close }
}
module.exports = { available, createDigiCamControl }
