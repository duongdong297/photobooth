const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createSessionFiles, listOwn } = require('../session-files')

module.exports = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'booth-sessions-'))
  const s1 = '20261204-120000-11111111-1111-4111-8111-111111111111'
  const s2 = '20261204-120000-22222222-2222-4222-8222-222222222222'
  try {
    const a = createSessionFiles(), b = createSessionFiles()
    await Promise.all([a.begin(dir, s1, 4), b.begin(dir, s2, 2)])
    const f1 = a.target(`${s1}_1.jpg`), f2 = b.target(`${s2}_1.jpg`)
    assert.notEqual(path.dirname(f1), path.dirname(f2))
    assert.deepEqual((await fs.readdir(dir)).sort(), ['001', '002'])
    assert.equal(path.basename(a.target(`${s1}.jpg`)), '5-ghep.jpg')
    assert.equal(path.basename(b.target(`${s2}.jpg`)), '3-ghep.jpg')
    assert.throws(() => a.target(`${s1}_5.jpg`), /slot/)
    assert.equal(a.originalDir(f1), path.dirname(f1))
    assert.equal(a.originalDir(a.target(`${s1}.jpg`)), null)
    await a.write(f1, Buffer.from('first'))
    const faulty = createSessionFiles({ ...fs, rename: async () => { throw new Error('I/O fault') } })
    await assert.rejects(faulty.write(f1, Buffer.from('replacement')), /I\/O fault/)
    assert.equal(await fs.readFile(f1, 'utf8'), 'first', 'failed replacement keeps original')
    await a.write(f1, Buffer.from('retake'))
    assert.equal(await fs.readFile(f1, 'utf8'), 'retake')
    const legacy = path.join(dir, '20261204-120000.jpg'), composite = a.target(`${s1}.jpg`)
    await fs.writeFile(legacy, 'old'); await fs.writeFile(composite, 'new')
    assert.deepEqual(new Set(await listOwn(dir)), new Set([legacy, composite]), 'legacy and session composites appear, not originals')
    const restarted = createSessionFiles()
    await restarted.begin(dir, '20261204-120000-33333333-3333-4333-8333-333333333333', 4)
    assert.ok((await fs.stat(path.join(dir, '003'))).isDirectory())
    assert.equal(await fs.readFile(f1, 'utf8'), 'retake', 'restart never overwrites earlier session')
    console.log('session folders: atomic allocation, slots, retake and I/O failure ok')
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
}
