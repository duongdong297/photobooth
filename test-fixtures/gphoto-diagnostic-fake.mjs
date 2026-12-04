#!/usr/bin/env node
// Synthetic process for testing the diagnostic harness; no camera access.
import fs from 'node:fs'
import readline from 'node:readline'
const mode = process.env.BOOTH_TEST_DIAG_MODE, log = process.env.BOOTH_TEST_DIAG_LOG, work = process.argv[process.argv.indexOf('--dir') + 1]
const send = message => { const body = Buffer.from(JSON.stringify(message)), header = Buffer.alloc(5); header.writeUInt32BE(body.length); process.stdout.write(Buffer.concat([header, body])) }
for await (const line of readline.createInterface({ input: process.stdin })) {
  const [idText, op] = line.split(' '), id = Number(idText); fs.appendFileSync(log, `${op}\n`)
  if (op === 'list') send({ id, ok: true, cameras: [{ id: 'gphoto:Canon EOS 5D Mark III' }] })
  else if (op === 'events' && mode === 'file') { fs.writeFileSync(`${work}/evidence`, 'fixture'); send({ id, ok: false, error: 'capture_uncertain', message: 'fixture recovery failure' }) }
  else send({ id, ok: true })
}
