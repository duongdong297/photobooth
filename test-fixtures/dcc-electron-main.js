// Test-only: exercise the Windows service branch on a GUI host with a loopback fake.
Object.defineProperty(process, 'platform', { value: 'win32' })
require('./electron-main')
