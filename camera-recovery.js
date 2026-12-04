// Durable ownership for files received by camera-helper. Unknown shots remain locked until reconciled.
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { constants } = require('node:fs')

function createCameraRecovery(root, io = fs) {
  const marker = path.join(root, 'UNCERTAIN'), session = path.join(root, 'SESSION')
  const safeId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
  async function claim() {
    await io.mkdir(root, { recursive: true })
    let file
    try { file = await io.open(session, 'wx'); await file.writeFile('Camera session requires reconciliation after restart.\n'); await file.sync(); return true }
    catch (e) { if (e.code === 'EEXIST') return false; throw e }
    finally { await file?.close() }
  }
  async function clearSession() { await io.unlink(session) }
  async function hasUncertain() { try { await io.access(marker); return true } catch (e) { if (e.code === 'ENOENT') return false; throw e } }
  async function archiveUncertain(cameraId) {
    if (typeof cameraId !== 'string' || !cameraId.startsWith('tether:')) throw new Error('Invalid camera identity')
    const dir = path.join(root, 'archive', randomUUID())
    await io.mkdir(dir, { recursive: true })
    let hadSession = false, hadMarker = false
    for (const source of [session, marker]) {
      let data
      try { data = await io.readFile(source) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
      const dest = await io.open(path.join(dir, path.basename(source)), 'wx')
      try { await dest.writeFile(data); await dest.sync() } finally { await dest.close() }
      if (source === marker) hadMarker = true; else hadSession = true
    }
    if (!hadSession) throw new Error('Camera session marker is missing; recovery remains locked')
    const record = await io.open(path.join(dir, 'operator.json'), 'wx')
    try { await record.writeFile(JSON.stringify({ confirmedCameraId: cameraId, previousCameraIdentity: 'unknown', confirmedAt: new Date().toISOString() }) + '\n'); await record.sync() } finally { await record.close() }
    const folder = await io.open(dir, 'r'); try { await folder.sync() } finally { await folder.close() }
    const parent = await io.open(path.dirname(dir), 'r'); try { await parent.sync() } finally { await parent.close() }
    await io.access(session)
    if (hadMarker) await io.unlink(marker)
    const rootDir = await io.open(root, 'r'); try { await rootDir.sync() } finally { await rootDir.close() }
  }
  async function begin() {
    await io.mkdir(root, { recursive: true })
    let file
    try { file = await io.open(marker, 'wx'); await file.writeFile('Shutter outcome requires reconciliation.\n'); await file.sync() }
    catch (e) { if (e.code === 'EEXIST') throw Object.assign(new Error('Previous camera outcome is unknown; reconcile it before another capture.'), { code: 'CAPTURE_UNCERTAIN' }); throw e }
    finally { await file?.close() }
  }
  async function folder(outputDir) {
    if (typeof outputDir !== 'string' || !path.isAbsolute(outputDir)) throw new Error('Invalid recovery destination')
    await io.mkdir(outputDir, { recursive: true })
    const base = await io.realpath(outputDir), target = path.join(base, '.camera-recovery')
    await io.mkdir(target, { recursive: true })
    const stat = await io.lstat(target)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid recovery directory')
    return target
  }
  async function stage(source, outputDir, expectedBytes, keepSource = false) {
    const id = randomUUID(), dir = await folder(outputDir), partial = path.join(dir, `${id}.part`), target = path.join(dir, `${id}.jpg`)
    // The helper's persistent copy remains if copying or syncing the chosen destination fails.
    await io.copyFile(source, partial, constants.COPYFILE_EXCL)
    const file = await io.open(partial, 'r+')
    try { await file.sync() } finally { await file.close() }
    const [original, copied] = await Promise.all([expectedBytes ? Promise.resolve(expectedBytes) : io.readFile(source), io.readFile(partial)])
    if (!original.equals(copied)) throw new Error('Recovery copy does not match the helper JPEG')
    await io.rename(partial, target)
    if (!keepSource) await io.unlink(source).catch(() => {})
    return id
  }
  async function resolved() { await io.unlink(marker) }
  async function ack(id, output, originalDir, outputDir) {
    if (!safeId(id) || typeof output !== 'string' || !path.isAbsolute(output)) throw new Error('Invalid recovery acknowledgement')
    const expected = await io.realpath(originalDir), actual = await io.realpath(path.dirname(output))
    if (expected !== actual || path.basename(output) !== path.basename(path.resolve(output))) throw new Error('Invalid original path')
    const source = path.join(await folder(outputDir), `${id}.jpg`)
    const stat = await io.lstat(source)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid recovery file')
    const targetStat = await io.lstat(output)
    if (!targetStat.isFile() || targetStat.isSymbolicLink()) throw new Error('Invalid original file')
    const [before, after] = await Promise.all([io.readFile(source), io.readFile(output)])
    if (!before.equals(after)) throw new Error('Original does not match recovery copy')
    await io.unlink(source)
  }
  return { claim, clearSession, hasUncertain, archiveUncertain, begin, stage, resolved, ack }
}
module.exports = { createCameraRecovery }
