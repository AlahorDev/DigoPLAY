'use strict';

// Embeds the DigoPLAY icon into DigoPLAY.exe after packaging, so shortcuts
// show the right logo without needing electron-builder's code-signing tools.
const path = require('path');
const rcedit = require('rcedit');

exports.default = async function setIcon(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  await rcedit(exe, {
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    'version-string': {
      ProductName: 'DigoPLAY',
      FileDescription: 'DigoPLAY',
      CompanyName: 'Alahor Lab',
    },
  });
};
