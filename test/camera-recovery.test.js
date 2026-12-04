const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createCameraRecovery } = require('../camera-recovery')
const { spawnSync } = require('node:child_process')

module.exports = async function testRecovery() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-recovery-test-'))
  try {
    const state = path.join(tmp, 'profile', 'camera-recovery'), output = path.join(tmp, 'chosen-output')
    const originals = path.join(output, 'event', 'Originals'), source = path.join(state, 'work', 'shot.jpg')
    const image = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9])
    await fs.mkdir(path.dirname(source), { recursive: true }); await fs.writeFile(source, image)
    const recovery = createCameraRecovery(state)
    assert.equal(await recovery.claim(), true)
    assert.equal(await createCameraRecovery(state).claim(), false, 'session marker persists across process restarts')
    await recovery.begin()
    await assert.rejects(createCameraRecovery(state).begin(), e => e.code === 'CAPTURE_UNCERTAIN')
    // The staging process exits before decoding or saving the original.
    const code = `const { createCameraRecovery } = require(process.argv[1]); createCameraRecovery(process.argv[2]).stage(process.argv[3], process.argv[4]).then(id => console.log(id)).catch(e => { console.error(e); process.exitCode = 1 })`
    const child = spawnSync(process.execPath, ['-e', code, require.resolve('../camera-recovery'), state, source, output], { encoding: 'utf8' })
    assert.equal(child.status, 0, child.stderr)
    const id = child.stdout.trim(), backup = path.join(output, '.camera-recovery', `${id}.jpg`)
    assert.deepEqual(await fs.readFile(backup), image)
    const restarted = createCameraRecovery(state)
    assert.deepEqual(await fs.readFile(backup), image)
    await fs.mkdir(originals, { recursive: true })
    const original = path.join(originals, 'one.jpg')
    await fs.writeFile(original, Buffer.from('wrong'))
    await assert.rejects(restarted.ack(id, original, originals, output), /does not match/)
    assert.deepEqual(await fs.readFile(backup), image)
    await fs.writeFile(original, image, { flush: true })
    await assert.rejects(restarted.ack('../bad', original, originals, output), /Invalid/)
    await assert.rejects(restarted.ack(id, original, path.join(output, '.camera-recovery'), output), /Invalid original path/)
    const unlinkFailure = createCameraRecovery(state, { ...fs, unlink: async file => { if (path.basename(file) === `${id}.jpg`) throw Object.assign(new Error('unlink failed'), { code: 'EIO' }); return fs.unlink(file) } })
    await assert.rejects(unlinkFailure.ack(id, original, originals, output), e => e.code === 'EIO')
    assert.deepEqual(await fs.readFile(backup), image, 'failed cleanup retains recovery copy')
    await restarted.ack(id, original, originals, output)
    await assert.rejects(fs.stat(backup), e => e.code === 'ENOENT')
    await recovery.resolved()
    await fs.writeFile(source, image)
    const failing = createCameraRecovery(state, { ...fs, copyFile: async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) } })
    await assert.rejects(failing.stage(source, output), e => e.code === 'ENOSPC')
    assert.deepEqual(await fs.readFile(source), image, 'failed copy preserves the helper file')
    const corruptCopy = createCameraRecovery(state, { ...fs, copyFile: async (_src, dest) => fs.writeFile(dest, 'corrupted') })
    await assert.rejects(corruptCopy.stage(source, output), /does not match/)
    assert.deepEqual(await fs.readFile(source), image, 'mismatched copy preserves the helper file')
    const syncFailure = createCameraRecovery(state, { ...fs, open: async (file, flags) => {
      if (String(file).endsWith('.part')) assert.equal(flags, 'r+', 'recovery copy must be writable for fsync on Windows')
      const handle = await fs.open(file, flags)
      return String(file).endsWith('.part') ? { sync: async () => { throw Object.assign(new Error('sync failed'), { code: 'EIO' }) }, close: () => handle.close() } : handle
    } })
    await assert.rejects(syncFailure.stage(source, output), e => e.code === 'EIO')
    assert.deepEqual(await fs.readFile(source), image, 'failed sync preserves the helper file')
    assert.ok((await fs.readdir(path.join(output, '.camera-recovery'))).some(f => f.endsWith('.part')))
    await recovery.begin()
    const markerBefore = await fs.readFile(path.join(state, 'UNCERTAIN'))
    const archiveFailure = createCameraRecovery(state, { ...fs, open: async (file, flags) => {
      const handle = await fs.open(file, flags)
      return flags === 'r' && path.dirname(String(file)) === path.join(state, 'archive')
        ? { sync: async () => { throw Object.assign(new Error('archive sync failed'), { code: 'EIO' }) }, close: () => handle.close() } : handle
    } })
    await assert.rejects(archiveFailure.archiveUncertain('tether:sim'), e => e.code === 'EIO')
    assert.deepEqual(await fs.readFile(path.join(state, 'UNCERTAIN')), markerBefore, 'failed archive leaves original marker locked')
    if (process.platform === 'win32') {
      await assert.rejects(recovery.archiveUncertain('tether:sim'), e => e.code === 'EPERM')
      assert.deepEqual(await fs.readFile(path.join(state, 'UNCERTAIN')), markerBefore, 'Windows directory fsync failure keeps capture locked')
      console.log('Windows recovery remains locked when directory fsync is unavailable')
    } else {
      await recovery.archiveUncertain('tether:sim')
      assert.equal(await recovery.hasUncertain(), false)
      const archives = await fs.readdir(path.join(state, 'archive'))
      assert.ok(archives.length >= 1)
      for (const archive of archives) {
        assert.deepEqual(await fs.readFile(path.join(state, 'archive', archive, 'UNCERTAIN')), markerBefore)
        assert.equal(JSON.parse(await fs.readFile(path.join(state, 'archive', archive, 'operator.json'), 'utf8')).previousCameraIdentity, 'unknown')
      }
    }
    assert.ok(await fs.stat(path.join(state, 'SESSION')), 'session remains locked across an interrupted recovery')
    console.log('camera recovery ok')
  } finally { await fs.rm(tmp, { recursive: true, force: true }) }
}
