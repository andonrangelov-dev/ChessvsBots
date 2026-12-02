import { execFileSync } from 'node:child_process';
// Native services bundle (www/native-services.bundle.js).
//  iOS (default):            src/native-services.js          — haptics, status bar, share, in-app App Store sheet. No ads, no purchases.
//  Android (TARGET_PLATFORM=android): src/native-services-android.js — the same + AdMob interstitials (Google UMP consent)
//                            and the one-time Google Play purchase "Remove Ads" (<BUNDLE_ID>.removeads).
//  CVB_ADS_MODE=test (default) uses Google demo ad units; CVB_ADS_MODE=production needs ADMOB_ANDROID_INTERSTITIAL_ID.
const target = (process.env.TARGET_PLATFORM || 'ios').trim();

if (target !== 'android') {
  execFileSync('npx', [
    '--no-install', 'esbuild', 'src/native-services.js',
    '--bundle', '--format=iife', '--platform=browser', '--target=es2020',
    '--outfile=www/native-services.bundle.js',
  ], { stdio: 'inherit' });
  execFileSync('node', ['scripts/verify-native-bundle.mjs'], { stdio: 'inherit' });
  console.log('Chess vs Bots: native bundle created (iOS, no ads).');
} else {
  const production = (process.env.CVB_ADS_MODE || 'test').trim() === 'production';
  const bundleId = (process.env.BUNDLE_ID || 'com.chessvsbots.app').trim();
  const androidAdUnit = (process.env.ADMOB_ANDROID_INTERSTITIAL_ID || '').trim();
  if (production && !/^ca-app-pub-\d{16}\/\d{10}$/.test(androidAdUnit)) {
    throw new Error('CVB_ADS_MODE=production requires your own ADMOB_ANDROID_INTERSTITIAL_ID (ca-app-pub-.../...).');
  }
  if (production && androidAdUnit.startsWith('ca-app-pub-3940256099942544/')) {
    throw new Error('Google sample ad unit is not permitted for a production release.');
  }
  execFileSync('npx', [
    '--no-install', 'esbuild', 'src/native-services-android.js',
    '--bundle', '--format=iife', '--platform=browser', '--target=es2020',
    '--outfile=www/native-services.bundle.js',
    '--define:__CVB_PRODUCT_ID__=' + JSON.stringify(bundleId + '.removeads'),
    '--define:__CVB_PRODUCTION_ADS__=' + (production ? 'true' : 'false'),
    '--define:__CVB_ANDROID_AD_UNIT_ID__=' + JSON.stringify(production ? androidAdUnit : ''),
    '--define:__CVB_TEST_AD_UNITS__=' + JSON.stringify(production ? {} : { android: 'ca-app-pub-3940256099942544/1033173712' }),
  ], { stdio: 'inherit' });
  execFileSync('node', ['scripts/verify-native-bundle.mjs'], { stdio: 'inherit' });
  console.log(production ? 'Chess vs Bots: Android bundle with REAL ads + Remove Ads.' : 'Chess vs Bots: Android bundle with Google demo TEST ads + Remove Ads.');
}
