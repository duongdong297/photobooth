// Exercises the real main-process camera broker with a delayed, detached helper reply.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const childProcess = require('node:child_process')
const Module = require('node:module')

async function run() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-late-test-'))
  const processes = []
  let shotReceived
  const received = new Promise(r => { shotReceived = r })
  const fakeSpawn = (_exe, args) => {
    const p = new EventEmitter(), workDir = args[args.indexOf('--dir') + 1]
    p.stdout = new EventEmitter(); p.stdin = new EventEmitter(); p.stdin.end = () => {}
    p.reply = message => { const b = Buffer.from(JSON.stringify(message)), h = Buffer.alloc(5); h.writeUInt32BE(b.length); p.stdout.emit('data', Buffer.concat([h, b])) }
    p.kill = () => { setImmediate(() => p.emit('exit', null, 'SIGKILL')); return true }
    p.shots = 0
    p.stdin.write = line => {
      const [rawId, op] = line.trim().split(' '), id = Number(rawId)
      if (op === 'shoot') {
        p.shots++
        const file = path.join(workDir, 'late.jpg')
        fs.writeFile(file, Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9])).then(() => shotReceived({ p, id, file }))
      } else setImmediate(() => p.reply({ id, ok: true, ...(op === 'list' ? { cameras: [{ id: 'sim' }] } : {}) }))
      return true
    }
    processes.push(p); return p
  }
  const originalLoad = Module._load, originalSpawn = childProcess.spawn
  const app = { isPackaged: false, getPath: () => path.join(tmp, 'profile'), on: (event, fn) => { if (event === 'will-quit') app.quitHandler = fn } }
  try {
    childProcess.spawn = fakeSpawn
    Module._load = function (name, parent, isMain) { return name === 'electron' ? { app, nativeImage: {} } : originalLoad.call(this, name, parent, isMain) }
    const Cameras = require('../cameras')
    Module._load = originalLoad; childProcess.spawn = originalSpawn
    await Cameras.open('tether:sim', () => {}, () => {})
    const pending = Cameras.shoot(path.join(tmp, 'output')).then(() => 'accepted', e => e.code)
    const late = await received
    await Cameras.close()
    assert.equal(await pending, 'CAPTURE_UNCERTAIN')
    await new Promise(r => setImmediate(r))
    await Cameras.open('tether:sim', () => {}, () => {})
    assert.equal(processes.length, 2)
    late.p.reply({ id: late.id, ok: false, error: 'pre_shutter_safe', message: 'old helper reply' })
    late.p.reply({ id: late.id, ok: true, file: late.file })
    await assert.rejects(Cameras.shoot(path.join(tmp, 'output')), e => e.code === 'CAPTURE_UNCERTAIN')
    assert.equal(processes[1].shots, 0, 'no shutter after reconnect while the old outcome is unresolved')
    assert.equal((await fs.readFile(late.file)).length, 5, 'late helper file remains recoverable')
    assert.ok(await fs.stat(path.join(tmp, 'profile', 'camera-recovery', 'UNCERTAIN')), 'lock survives restart')
    await Cameras.close()
    app.quitHandler()
    await new Promise(r => setTimeout(r, 50))
    assert.equal((await fs.readFile(late.file)).length, 5, 'normal app shutdown does not delete late helper files')
    console.log('late helper reply and reconnect ok')
  } finally {
    Module._load = originalLoad; childProcess.spawn = originalSpawn
    await fs.rm(tmp, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
