const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function createSessionFiles(io = fs) {
  const sessions = new Map()
  async function begin(eventDir, stamp, shots) {
    if (typeof stamp !== 'string' || !/^\d{8}-\d{6}-[0-9a-f-]{36}$/.test(stamp) || !Number.isInteger(shots) || shots < 1 || shots > 100 || sessions.has(stamp)) throw new Error('Invalid photo session')
    await io.mkdir(eventDir, { recursive: true })
    for (let n = 1; n < 1000000; n++) {
      const dir = path.join(eventDir, String(n).padStart(3, '0'))
      try { await io.mkdir(dir); sessions.set(stamp, { dir, shots }); return }
      catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    throw new Error('No available session folder')
  }
  function target(name) {
    if (typeof name !== 'string') return null
    const m = /^(\d{8}-\d{6}-[0-9a-f-]{36})(?:_(\d+))?\.jpg$/.exec(name)
    if (!m) return null
    const s = sessions.get(m[1]); if (!s) return null
    const slot = m[2] ? Number(m[2]) : 0
    if (m[2] && (!Number.isInteger(slot) || slot < 1 || slot > s.shots || String(slot) !== m[2])) throw new Error('Invalid photo slot')
    return path.join(s.dir, slot ? `${slot}.jpg` : `${s.shots + 1}-ghep.jpg`)
  }
  function originalDir(file) {
    if (typeof file !== 'string') return null
    for (const s of sessions.values()) {
      for (let n = 1; n <= s.shots; n++) if (file === path.join(s.dir, `${n}.jpg`)) return s.dir
    }
    return null
  }
  async function write(file, data) {
    const tmp = path.join(path.dirname(file), `.${randomUUID()}.part`)
    try { await io.writeFile(tmp, data, { flag: 'wx', flush: true }); await io.rename(tmp, file) }
    catch (e) { await io.unlink(tmp).catch(() => {}); throw e }
  }
  return { begin, target, originalDir, write }
}
async function listOwn(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const paths = entries.filter(e => e.isFile() && /^\d{8}-\d{6}(?:-[0-9a-f-]{36})?\.jpg$/i.test(e.name)).map(e => path.join(dir, e.name))
  for (const e of entries.filter(e => e.isDirectory() && /^\d{3,}$/.test(e.name))) {
    const folder = path.join(dir, e.name)
    for (const f of await fs.readdir(folder, { withFileTypes: true }).catch(() => []))
      if (f.isFile() && /^\d+-ghep\.jpg$/i.test(f.name)) paths.push(path.join(folder, f.name))
  }
  const dated = await Promise.all(paths.map(async file => ({ file, mtime: await fs.stat(file).then(s => s.mtimeMs, () => 0) })))
  return dated.sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file)).slice(0, 12).map(x => x.file)
}
module.exports = { createSessionFiles, listOwn }
