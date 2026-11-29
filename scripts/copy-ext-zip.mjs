import { copyFileSync } from 'node:fs';
copyFileSync('shop-logger-extension.zip', 'dist/shop-logger-extension.zip');
console.log('copied extension zip into dist/');
