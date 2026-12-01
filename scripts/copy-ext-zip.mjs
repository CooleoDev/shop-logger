import { copyFileSync } from 'node:fs';
copyFileSync('sideboard-extension.zip', 'dist/sideboard-extension.zip');
console.log('copied extension zip into dist/');
