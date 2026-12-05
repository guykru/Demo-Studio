// electron-builder afterPack hook: ad-hoc sign the macOS app bundle.
// electron-builder 25 has no ad-hoc identity ("-") and, with `mac.identity: null`, skips signing and
// the afterSign hook. Renaming Electron.app breaks its seal; on Apple Silicon a quarantined app with a
// broken seal shows "beschädigt" with no "Open Anyway". An ad-hoc signature restores a valid seal, so
// Gatekeeper treats it as an unidentified developer (Privacy & Security offers "Dennoch öffnen").
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

function adhocSign(context, exec = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })) {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  exec('codesign', ['--force', '--deep', '--sign', '-', app])
}

module.exports = { adhocSign, default: async context => adhocSign(context) }
