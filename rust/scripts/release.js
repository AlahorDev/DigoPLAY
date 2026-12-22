'use strict';

// Prepares the files of a GitHub release in rust/target/publicar: the installer and the
// latest.yml that the Electron version (up to v1.0.11) reads to update itself.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const { version } = require(path.join(root, 'package.json'));
const setup = path.join(root, `rust/target/release/bundle/nsis/DigoPLAY_${version}_x64-setup.exe`);
const out = path.join(root, 'rust/target/publicar');
const name = `DigoPLAY-Setup-${version}.exe`;

const data = fs.readFileSync(setup);
const sha512 = crypto.createHash('sha512').update(data).digest('base64');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, name), data);
fs.writeFileSync(path.join(out, 'latest.yml'), `version: ${version}
files:
  - url: ${name}
    sha512: ${sha512}
    size: ${data.length}
path: ${name}
sha512: ${sha512}
releaseDate: '${new Date().toISOString()}'
`);
console.log(`${name}: ${(data.length / 1e6).toFixed(1)} MB`);
