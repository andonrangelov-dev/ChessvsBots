import { readFileSync, statSync } from 'node:fs';
const file = 'www/native-services.bundle.js';
const source = readFileSync(file, 'utf8');
if (statSync(file).size < 3000 || !source.includes('ChessNative')) {
  throw new Error('FATAL: native JS bundle is missing. Run npm run native:bundle before packaging.');
}
const android = (process.env.TARGET_PLATFORM || 'ios').trim() === 'android';
if (android) {
  // Google Play build: ads + "Remove Ads" must be present
  for (const needed of ['AdMob', 'removeads', 'purchaseRemoveAds', 'showInterstitial', 'backButton', '__cvbHandleBack']) {
    if (!source.includes(needed)) throw new Error('FATAL: the Android bundle lacks ads / purchase code: ' + needed);
  }
  console.log('PASS: Android native bundle with ads and Remove Ads (' + statSync(file).size + ' bytes).');
} else {
  // iOS build: no ads, no purchases
  for (const banned of ['admob', 'AdMob', 'native-purchases', 'NativePurchases', 'interstitial', 'removeads']) {
    if (source.includes(banned)) throw new Error('FATAL: the iOS bundle still contains ads / purchase code: ' + banned);
  }
  console.log('PASS: native bundle created, no ads or purchase code (' + statSync(file).size + ' bytes).');
}
