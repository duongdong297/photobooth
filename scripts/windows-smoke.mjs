// Packaged Electron smoke: only fake webcam, a temporary profile and local CDP are used.
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const executable = process.argv[2]
assert.ok(executable, 'pass the packaged executable path')
const artifacts = path.resolve(process.argv[3] || 'artifacts/windows-smoke')
await fs.mkdir(artifacts, { recursive: true })
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'booth-windows-smoke-'))
const profile = path.join(tmp, 'profile'), output = path.join(tmp, 'photos')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const log = async message => { console.log(message); await fs.appendFile(path.join(artifacts, 'smoke.log'), `${message}\n`) }
const proc = spawn(executable, [`--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--remote-debugging-port=9334'], { stdio: ['ignore', 'pipe', 'pipe'] })
let stderr = '', launchError, ws, id = 0
proc.on('error', error => { launchError = error })
proc.stderr.on('data', data => { stderr += data })
proc.stdout.on('data', data => { stderr += data })
const pending = new Map(), exceptions = []
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id
  const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)) }, 10000)
  pending.set(requestId, response => { clearTimeout(timer); response.error ? reject(new Error(JSON.stringify(response.error))) : resolve(response.result) })
  ws.send(JSON.stringify({ id: requestId, method, params }))
})
const evaluate = async expression => {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const until = async (expression, timeout = 30000) => {
  for (let elapsed = 0; elapsed < timeout; elapsed += 200) {
    if (launchError) throw launchError
    if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`Electron exited early: ${proc.exitCode ?? proc.signalCode}`)
    if (await evaluate(expression).catch(() => false)) return
    await sleep(200)
  }
  throw new Error(`timeout: ${expression}`)
}
const screenshot = async name => fs.writeFile(path.join(artifacts, name), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
try {
  await log(`executable: ${executable}`)
  let page
  for (let i = 0; i < 150 && !page; i++) {
    if (launchError) throw launchError
    if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`Electron exited early: ${proc.exitCode ?? proc.signalCode}`)
    page = await fetch('http://127.0.0.1:9334/json/list', { signal: AbortSignal.timeout(1000) }).then(r => r.json()).then(pages => pages.find(p => p.type === 'page' && p.url.includes('index.html'))).catch(() => null)
    if (!page) await sleep(200)
  }
  assert.ok(page, 'Electron window/CDP not found')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text)
    if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
  })
  await cdp('Runtime.enable')
  await until('typeof Setup !== "undefined" && document.querySelector("#setup").open')
  for (let i = 0; i < 4; i++) await evaluate('document.querySelector("#setupNext").click()')
  await until('typeof stream !== "undefined" && !!stream && video.videoWidth > 0 && video.videoHeight > 0 && !!template')
  await log('live view ready')
  await evaluate(`booth.saveSettings({ ...settings, outputDir: ${JSON.stringify(output)}, eventName: 'Windows Smoke', templateId: 'builtin:classic-strip', countdown: 1, betweenShots: 0, reviewSeconds: 60, autoPrint: false, noBlink: false, enhance: false, modePhoto: true, modeBoomerang: false, modeVideo: false }).then(s => { settings = s; return applySettings() })`)
  await until('!!stream && video.videoWidth > 0 && template.id === "builtin:classic-strip"')
  await evaluate('document.querySelector("#attract").click()')
  await until('screen() === "capture" && document.querySelector("#count").textContent === "1"')
  await screenshot('countdown.png')
  await log('start and countdown ok')
  await until('screen() === "review"')
  await until('!!current.saved')
  await evaluate('current.saved')
  await screenshot('review.png')
  const dirs = await fs.readdir(output); assert.equal(dirs.length, 1, `expected one event folder: ${dirs}`)
  const folder = path.join(output, dirs[0]), files = (await fs.readdir(folder, { recursive: true })).filter(f => f.endsWith('.jpg')).sort()
  assert.equal(files.length, 5, `expected four shots and one composite: ${files}`)
  assert.deepEqual(files.map(f => path.basename(f)).sort(), ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5-ghep.jpg'])
  assert.equal(new Set(files.map(f => path.dirname(f))).size, 1)
  for (const file of files) {
    const data = await fs.readFile(path.join(folder, file))
    assert.ok(data.length > 100 && data[0] === 0xff && data[1] === 0xd8 && data.at(-2) === 0xff && data.at(-1) === 0xd9, `invalid JPEG: ${file}`)
  }
  assert.deepEqual(exceptions, [], 'uncaught renderer errors')
  const previous = await Promise.all(files.map(f => fs.readFile(path.join(folder, f))))
  await evaluate('Review.finish()')
  await until(`screen() === 'attract'`)
  await evaluate('document.querySelector("#attract").click()')
  await until(`screen() === 'review'`)
  await until('!!current.saved')
  const second = await evaluate('current.saved')
  assert.notEqual(path.dirname(second.file), path.dirname(path.join(folder, files[0])))
  assert.deepEqual((await fs.readdir(path.dirname(second.file))).sort(), ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5-ghep.jpg'])
  for (let i = 0; i < files.length; i++) assert.deepEqual(await fs.readFile(path.join(folder, files[i])), previous[i], 'first session remains intact')
  await log(`two sessions: four JPEGs and composite each, first unchanged: ${files.join(', ')}`)
  await log('all ok')
} catch (error) {
  if (ws?.readyState === WebSocket.OPEN) await screenshot('failure.png').catch(() => {})
  await log(`FAILED: ${error.stack || error}`)
  process.exitCode = 1
} finally {
  if (stderr) await fs.writeFile(path.join(artifacts, 'electron.log'), stderr)
  if (ws?.readyState === WebSocket.OPEN) ws.close()
  if (proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise(resolve => proc.once('exit', resolve))
    proc.kill()
    await Promise.race([exited, sleep(5000)])
  }
  await fs.rm(tmp, { recursive: true, force: true }).catch(error => log(`temporary cleanup failed: ${error.message}`))
}
