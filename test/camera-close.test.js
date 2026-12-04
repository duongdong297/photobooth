const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const child = require('node:child_process')
const Module = require('node:module')

async function run() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-close-test-'))
  const originalLoad = Module._load, originalSpawn = child.spawn, modulePath = require.resolve('../cameras')
  let failClose = false, shots = 0
  const app = { isPackaged: false, getPath: () => path.join(tmp, 'profile'), on: (event, fn) => { app[event] = fn }, quit: () => { app.didQuit = true } }
  child.spawn = (_exe, args) => {
    const p = new EventEmitter(), dir = args[args.indexOf('--dir') + 1]
    p.stdout = new EventEmitter(); p.stdin = new EventEmitter(); p.stdin.end = () => {}; p.kill = () => {}
    p.stdin.write = line => {
      const [rawId, op] = line.trim().split(' '), id = Number(rawId)
      const reply = async () => {
        const result = { id, ok: true }
        if (op === 'close' && failClose) Object.assign(result, { ok: false, message: 'close failed' })
        if (op === 'shoot') { shots++; result.file = path.join(dir, `${shots}.jpg`); await fs.writeFile(result.file, Buffer.from([255, 216, 1, 255, 217])) }
        const b = Buffer.from(JSON.stringify(result)), h = Buffer.alloc(5); h.writeUInt32BE(b.length); p.stdout.emit('data', Buffer.concat([h, b]))
      }
      setImmediate(() => reply().catch(e => { throw e })); return true
    }
    return p
  }
  Module._load = function (name, parent, isMain) { return name === 'electron' ? { app, nativeImage: {} } : originalLoad.call(this, name, parent, isMain) }
  const load = () => { delete require.cache[modulePath]; return require(modulePath) }
  const output = path.join(tmp, 'output'), open = c => c.open('tether:sim', () => {}, () => {})
  try {
    let c = load()
    await open(c); await c.shoot(output); await c.close()
    await assert.rejects(fs.stat(path.join(tmp, 'profile/camera-recovery/SESSION')), { code: 'ENOENT' })
    c = load(); await open(c); await c.shoot(output)
    let prevented = false
    app['before-quit']({ preventDefault: () => { prevented = true } })
    for (let i = 0; i < 100 && !app.didQuit; i++) await new Promise(r => setTimeout(r, 5))
    assert.ok(prevented && app.didQuit, 'quit waits for clean close')
    await assert.rejects(fs.stat(path.join(tmp, 'profile/camera-recovery/SESSION')), { code: 'ENOENT' })
    c = load(); await open(c); failClose = true; await c.close()
    c = load(); await open(c)
    await assert.rejects(c.shoot(output), e => e.code === 'CAPTURE_UNCERTAIN')
    assert.equal(shots, 2, 'failed close remains locked on restart')
    await c.close()
    const state = path.join(tmp, 'profile', 'camera-recovery')
    await fs.unlink(path.join(state, 'SESSION'))
    await fs.writeFile(path.join(state, 'UNCERTAIN'), 'legacy unknown outcome')
    c = load(); await open(c)
    assert.equal(c.recoveryStatus().locked, true, 'legacy uncertain marker locks even when SESSION was absent')
    await assert.rejects(c.shoot(output), e => e.code === 'CAPTURE_UNCERTAIN')
    console.log('clean close and restart; failed close remains locked ok')
  } finally {
    Module._load = originalLoad; child.spawn = originalSpawn; delete require.cache[modulePath]
    await fs.rm(tmp, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
