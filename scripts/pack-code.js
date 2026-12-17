'use strict';
// אורז את קוד התוכנה (התיקייה app) לקובץ ‎.asar אחד – זה "העדכון הקטן" –
// ויוצר את הקובץ code-update.json שמתאר אותו.
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');

(async () => {
  const root = path.join(__dirname, '..');
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app', 'app.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (app.version !== pkg.version) throw new Error(`app.json ${app.version} != package.json ${pkg.version}`);
  const out = path.join(root, 'dist');
  fs.mkdirSync(out, { recursive: true });
  const file = `MachberetYeda-code-${app.version}.asar`;
  await asar.createPackage(path.join(root, 'app'), path.join(out, file));
  const size = fs.statSync(path.join(out, file)).size;
  const manifest = { version: app.version, minShell: app.minShell, file, size };
  fs.writeFileSync(path.join(out, 'code-update.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
