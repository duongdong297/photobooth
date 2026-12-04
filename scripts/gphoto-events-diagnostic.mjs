// Operator-only: no shutter command. Keep the helper alive on any uncertain event or timeout.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
const [helper, work] = process.argv.slice(2)
if (!helper || !work || !path.isAbsolute(helper) || !path.isAbsolute(work) || process.argv.length !== 4) throw Error('usage: node scripts/gphoto-events-diagnostic.mjs <absolute helper> <absolute existing recovery work directory>')
if (!(await fs.lstat(work)).isDirectory()) throw Error('work must be an existing directory')
const env = { ...process.env }
for (const k of Object.keys(env)) if (k.startsWith('DYLD_') || ['IOLIBS', 'CAMLIBS', 'VCAMERADIR', 'BOOTH_SIM_CAMERA'].includes(k)) delete env[k]
env.BOOTH_GPHOTO_DIAGNOSTIC = '1'; env.BOOTH_GPHOTO_EVENT_TRACE = '1'
const p = spawn(helper, ['--dir', work], { env, stdio: ['pipe', 'pipe', 'pipe'] })
p.stderr.pipe(process.stderr)
p.stdin.on('error', () => {})
let buf = Buffer.alloc(0), seq = 0, pending = new Map(), holding = false
p.stdout.on('data', d => {
  buf = Buffer.concat([buf, d])
  while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(0)) {
    const n = buf.readUInt32BE(0), kind = buf[4], body = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n)
    if (kind !== 0) continue
    const m = JSON.parse(body); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id) } else console.log('event', JSON.stringify(m))
  }
})
p.on('exit', (code, signal) => { if (holding) console.error('HOLD: helper stopped unexpectedly', { code, signal }); for (const done of pending.values()) done({ ok: false, error: 'helper_exit' }); pending.clear() })
p.on('error', e => { console.error('helper error:', e.message); for (const done of pending.values()) done({ ok: false, error: 'helper_error' }); pending.clear() })
const call = op => new Promise(resolve => {
  const id = ++seq, timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'timeout' }) }, 20000)
  pending.set(id, m => { clearTimeout(timer); resolve(m) }); p.stdin.write(`${id} ${op}\n`)
})
const hold = () => {
  holding = true; process.exitCode = 1
  console.error(`HOLD: no further camera commands; helper pid ${p.pid}, recovery directory ${work}. Do not terminate before assessing unassigned data.`)
  process.on('SIGINT', () => console.error('HOLD: helper remains active; coordinate recovery before stopping it.'))
  process.on('SIGTERM', () => console.error('HOLD: helper remains active; coordinate recovery before stopping it.'))
}
let opened = false, opening = false
try {
  const list = await call('list'), camera = list.cameras?.find(c => c.id === 'gphoto:Canon EOS 5D Mark III')
  if (!camera) throw Error('Canon 5D Mark III not found; no diagnostic run')
  opening = true
  const open = await call(`open ${camera.id}`); if (open.error !== 'timeout') opening = false
  if (!open.ok) throw Error(`open failed: ${open.error}: ${open.message || ''}`)
  opened = true
  const events = await call('events'); console.log('events', JSON.stringify(events))
  if (!events.ok) {
    hold()
  } else {
    const closed = await call('close'); console.log('close', JSON.stringify(closed))
    if (!closed.ok) hold()
    else { opened = false; const exit = once(p, 'exit'); p.stdin.end(); await exit }
  }
} catch (e) {
  console.error('STOP', e.message)
  if (opened || opening) hold()
  else { p.stdin.end(); process.exitCode = 1 }
}
