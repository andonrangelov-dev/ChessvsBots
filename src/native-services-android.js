// Chess vs Bots — native services for the ANDROID (Google Play) build: AdMob interstitials + Google UMP consent,
// Google Play Billing "Remove Ads" (one-time), haptics, status bar, share. Same architecture as Chess Tactics Gym.
// The iOS build keeps using src/native-services.js (no ads, no purchases); scripts/bundle-native.mjs picks the entry
// by TARGET_PLATFORM. Values are injected at build time. Test builds (CVB_ADS_MODE=test) use Google demo interstitials.
// Released under GPL v3 with the app.
import { Capacitor } from '@capacitor/core';
import { AdMob, AdmobConsentStatus } from '@capacitor-community/admob';
import { NativePurchases, PURCHASE_TYPE } from '@capgo/native-purchases';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { InAppReview } from '@capacitor-community/in-app-review';
import { App } from '@capacitor/app';

const PRODUCT_ID = __CVB_PRODUCT_ID__;
// Google demo units are injected only into test builds, so a production bundle never contains them.
const TEST_AD_UNITS = __CVB_TEST_AD_UNITS__;
const isProductionAds = __CVB_PRODUCTION_ADS__;
const productionAdUnits = { ios: '', android: __CVB_ANDROID_AD_UNIT_ID__ };
const isNative = Capacitor.isNativePlatform();
const platform = Capacitor.getPlatform();
const adsUnit = isProductionAds ? productionAdUnits[platform] : TEST_AD_UNITS[platform];
const cacheKey = 'chessvsbots_removeads_verified_v1';

// Localised messages come from the game's i18n (keys ns_*); English is the fallback.
const T = (key, fallback, vars) => {
  let s = fallback;
  try { const v = window.t && window.t(key); if (v && v !== key) s = v; } catch (_) {}
  if (vars) for (const k of Object.keys(vars)) s = s.replace('{' + k + '}', vars[k]);
  return s;
};
const el = id => document.getElementById(id);
const purchaseStatus = (message, kind = '') => {
  const e = el('removeAdsState');
  if (e) { e.textContent = message; e.className = 'premium-state ' + kind; }
};
const buyButton = () => el('removeAdsButton');
const priceTag = () => el('removeAdsPrice');
const retryButton = () => el('removeAdsRetryButton');

let storeRequestPromise = null;
let initialised = false;
let enabled = false;
let storeAvailable = false;
let hasRemovedAds = false;
try { hasRemovedAds = localStorage.getItem(cacheKey) === 'yes'; } catch (_) {}   // cached for offline launches; re-verified with the store
let adReady = false, adBusy = false, loadingAd = false;
let adConsentAllowed = false, privacyOptionsRequired = false, initializedAds = false;
let adsInitPromise = null, adEventsRegistered = false, lastAdSetupAttempt = 0;
let purchaseCheckPromise = Promise.resolve();

function emitState() {
  try { window.dispatchEvent(new CustomEvent('chess-ads-state', { detail: { removed: hasRemovedAds, canRequestAds: adConsentAllowed, privacyOptionsRequired } })); } catch (_) {}
}
function describeError(err) {
  if (err == null) return 'No details returned';
  const code = err.code != null ? 'code=' + String(err.code) + '; ' : '';
  return (code + String(err.message || err.errorMessage || err)).slice(0, 250);
}
// A bridge call can stay pending: never leave the UI waiting forever.
async function timedNative(step, action, ms = 18000) {
  let timeoutId;
  try {
    return await Promise.race([
      Promise.resolve().then(action),
      new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error(step + ' timed out after ' + ms + ' ms')), ms); }),
    ]);
  } finally { clearTimeout(timeoutId); }
}

function updatePurchaseUI() {
  const buy = buyButton();
  if (buy) {
    if (hasRemovedAds) {
      buy.textContent = T('ns_removed_btn', 'Ads removed ✓');
      buy.disabled = true;
      if (priceTag()) priceTag().textContent = T('ns_ad_free', 'Ad-free forever');
      purchaseStatus(T('ns_active', 'Your purchase is active. Thank you!'), 'ok');
    } else {
      buy.textContent = T('ns_buy', 'Remove Ads');
      buy.disabled = !storeAvailable;
    }
  }
  const retry = retryButton();
  if (retry) retry.hidden = hasRemovedAds || storeAvailable || !isNative;
  const privacyButton = el('privacyOptionsButton');
  if (privacyButton) privacyButton.hidden = !isNative || !privacyOptionsRequired;
  emitState();
}
function hasValidPurchase(tx) {
  if (!tx || tx.productIdentifier !== PRODUCT_ID) return false;
  if (tx.revocationDate || tx.refundDate) return false;
  // Google Play: a completed purchase (PENDING never removes ads). The plugin acknowledges it; the flag is not always returned.
  if (platform === 'android') return tx.purchaseState === undefined || tx.purchaseState === 'PURCHASED' || String(tx.purchaseState) === '1';
  return platform === 'ios' && typeof tx.transactionId === 'string' && !!tx.transactionId;   // StoreKit 2 verified current entitlement
}
function setPurchased() {
  hasRemovedAds = true;
  try { localStorage.setItem(cacheKey, 'yes'); } catch (_) {}
  adReady = false;
  updatePurchaseUI();
}
async function checkPurchases() {
  const data = await NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP, onlyCurrentEntitlements: platform === 'ios' });
  if (!Array.isArray(data.purchases)) throw new Error('Invalid purchase history response');
  if (data.purchases.some(hasValidPurchase)) { setPurchased(); return true; }
  // A definitive store answer without the entitlement (e.g. refund) must not leave a stale cache.
  hasRemovedAds = false;
  try { localStorage.removeItem(cacheKey); } catch (_) {}
  updatePurchaseUI();
  return false;
}
const matchingProduct = p => p && (p.identifier === PRODUCT_ID || p.productIdentifier === PRODUCT_ID);
async function loadStoreProduct() {
  const response = await NativePurchases.getProducts({ productIdentifiers: [PRODUCT_ID], productType: PURCHASE_TYPE.INAPP });
  const products = Array.isArray(response?.products) ? response.products : [];
  const found = products.find(matchingProduct);
  if (found) return found;
  try {   // documented single-product API as a fallback
    const single = await NativePurchases.getProduct({ productIdentifier: PRODUCT_ID, productType: PURCHASE_TYPE.INAPP });
    if (matchingProduct(single?.product)) return single.product;
  } catch (err) { console.warn('ChessVsBots single-product query failed', err); }
  return null;
}
async function refreshStore() {
  if (!isNative) { purchaseStatus(T('ns_web', 'Available in the installed mobile app after store setup.')); return; }
  if (hasRemovedAds) { updatePurchaseUI(); return; }
  if (storeRequestPromise) return storeRequestPromise;
  storeRequestPromise = (async () => {
    storeAvailable = false;
    if (priceTag()) priceTag().textContent = T('ns_checking_price', 'Checking store price…');
    updatePurchaseUI();
    purchaseStatus(T('ns_checking', 'Checking App Store / Google Play…'));
    try {
      const supported = await NativePurchases.isBillingSupported();
      const yes = typeof supported === 'boolean' ? supported : (supported?.isBillingSupported ?? supported?.supported ?? false);
      if (!yes) { purchaseStatus(T('ns_unsupported', 'In-app purchases are not available on this device.')); return; }
      const product = await loadStoreProduct();
      if (!product) { purchaseStatus(T('ns_no_product', 'The store has not returned this product yet. Try again shortly.'), 'error'); return; }
      const formatted = product.priceString || product.localizedPrice || product.formattedPrice || product.priceFormatted;
      if (typeof formatted !== 'string' || !formatted.trim()) { purchaseStatus(T('ns_no_price', 'The store returned the product without a price.'), 'error'); return; }
      storeAvailable = true;
      if (priceTag()) priceTag().textContent = T('ns_one_time', '{price} · one time', { price: formatted });
      purchaseStatus(T('ns_restorable', 'One-time purchase. Restorable on your devices.'));
    } catch (err) {
      console.warn('ChessVsBots store check failed', err);
      purchaseStatus(T('ns_store_unavailable', 'Store unavailable right now. Please try again later.'), 'error');
    } finally {
      if (!storeAvailable && priceTag()) priceTag().textContent = T('ns_price_unavailable', 'Price currently unavailable');
      updatePurchaseUI();
    }
  })();
  try { await storeRequestPromise; } finally { storeRequestPromise = null; }
}
async function purchaseRemoveAds() {
  if (!isNative || !storeAvailable || hasRemovedAds) { await refreshStore(); return; }
  purchaseStatus(T('ns_opening', 'Opening the purchase sheet…'));
  try {
    const purchase = await NativePurchases.purchaseProduct({ productIdentifier: PRODUCT_ID, productType: PURCHASE_TYPE.INAPP });
    if (hasValidPurchase(purchase) || await checkPurchases()) {
      setPurchased();
      purchaseStatus(T('ns_done', 'Purchase complete — ads are now disabled.'), 'ok');
    } else purchaseStatus(T('ns_not_completed', 'Purchase has not been completed yet.'), 'error');
  } catch (err) {
    purchaseStatus(T('ns_cancelled', 'Purchase cancelled or unavailable. No change was made.'), 'error');
    console.warn('ChessVsBots purchase not completed', err);
  }
  updatePurchaseUI();
}
async function restorePurchases() {
  if (!isNative) { purchaseStatus(T('ns_web_restore', 'Use the installed iPhone / Android app to restore.')); return; }
  purchaseStatus(T('ns_restoring', 'Restoring purchases…'));
  try {
    await NativePurchases.restorePurchases();
    if (await checkPurchases()) purchaseStatus(T('ns_restored', 'Your Remove Ads purchase has been restored.'), 'ok');
    else purchaseStatus(T('ns_none_found', 'No Remove Ads purchase was found for this store account.'));
  } catch (err) {
    purchaseStatus(T('ns_restore_failed', 'Could not restore purchases. Check your store account and try again.'), 'error');
    console.warn('ChessVsBots restore failed', err);
  }
  updatePurchaseUI();
}

// ── Ads: Google UMP consent first, then iOS ATT, then SDK start, then load/show ─────────────
let settleAd = null;
const settleInterstitial = didShow => { if (settleAd) settleAd(didShow); };
async function preloadAd() {
  if (!isNative || !enabled || hasRemovedAds || !adConsentAllowed || !adsUnit || loadingAd || adReady || adBusy) return;
  loadingAd = true;
  try {
    await timedNative('AdMob.prepareInterstitial', () => AdMob.prepareInterstitial({ adId: adsUnit, isTesting: !isProductionAds }), 18000);
    adReady = true;
  } catch (err) {
    adReady = false;
    console.warn('ChessVsBots interstitial could not be loaded', describeError(err));
  } finally { loadingAd = false; }
}
async function setupAds({ force = false } = {}) {
  if (!isNative || hasRemovedAds || !adsUnit) return false;
  if (enabled && adConsentAllowed) return true;
  if (adsInitPromise) {
    const current = await adsInitPromise;
    if (current || !force) return current;
  }
  if (!force && Date.now() - lastAdSetupAttempt < 15000) return false;
  lastAdSetupAttempt = Date.now();
  const task = (async () => {
    try {
      let consent = await timedNative('AdMob.requestConsentInfo', () => AdMob.requestConsentInfo(), 18000);
      if (consent?.isConsentFormAvailable && consent.status === AdmobConsentStatus.REQUIRED) {
        consent = await AdMob.showConsentForm();       // no timeout: the user must be able to read and choose
      }
      adConsentAllowed = consent?.canRequestAds === true;
      privacyOptionsRequired = consent?.privacyOptionsRequirementStatus === 'REQUIRED';
      updatePurchaseUI();
      if (!adConsentAllowed) { enabled = false; return false; }
      // iOS App Tracking Transparency prompt (after the UMP form, before any ad request)
      if (platform === 'ios') {
        try {
          const att = await AdMob.trackingAuthorizationStatus();
          if (att?.status === 'notDetermined') await timedNative('AdMob.requestTrackingAuthorization', () => AdMob.requestTrackingAuthorization(), 120000);
        } catch (err) { console.warn('ChessVsBots ATT prompt skipped', describeError(err)); }
      }
      if (!initializedAds) {
        await timedNative('AdMob.initialize', () => AdMob.initialize({ initializeForTesting: !isProductionAds }), 18000);
        initializedAds = true;
      }
      if (!adEventsRegistered) {
        await timedNative('AdMob.addListener', async () => {
          await AdMob.addListener('interstitialAdDismissed', () => settleInterstitial(true));
          await AdMob.addListener('interstitialAdFailedToShow', () => settleInterstitial(false));
          await AdMob.addListener('interstitialAdFailedToLoad', error => console.warn('ChessVsBots ad load failed', describeError(error)));
        }, 12000);
        adEventsRegistered = true;
      }
      enabled = true;
      await preloadAd();
      return true;
    } catch (err) {
      enabled = false;
      console.warn('ChessVsBots AdMob initialization failed', describeError(err));
      return false;
    }
  })();
  adsInitPromise = task;
  try { return await task; } finally { if (adsInitPromise === task) adsInitPromise = null; }
}
// Called by the game once consent should be resolved (about 0.6 s after start).
async function requestConsent() {
  try { await purchaseCheckPromise; } catch (_) {}          // purchasers never see a consent form
  if (hasRemovedAds || !isNative) return { canRequestAds: false };
  await setupAds({ force: true });
  return { canRequestAds: adConsentAllowed };
}
async function showInterstitial(opts) {
  if (!isNative || !adsUnit || hasRemovedAds) return false;
  // onlyIfReady (used between puzzles): decided BEFORE any setup/load work, so an ad that was not ready at the tap is skipped, never waited for
  if (opts && opts.onlyIfReady && !adReady) { void setupAds().then(ok => ok && preloadAd()).catch(() => {}); return false; }
  await setupAds();
  if (!enabled || !adConsentAllowed || adBusy) return false;
  if (loadingAd) {
    const started = Date.now();
    while (loadingAd && Date.now() - started < 4500) await new Promise(r => setTimeout(r, 150));
  }
  if (!adReady) await preloadAd();
  if (!adReady || hasRemovedAds) return false;
  adBusy = true; adReady = false;
  let timer;
  const finished = new Promise(resolve => {
    settleAd = shown => { clearTimeout(timer); resolve(shown); };
    timer = setTimeout(() => settleInterstitial(false), 45000);
  });
  try {
    await timedNative('AdMob.showInterstitial', () => AdMob.showInterstitial(), 14000);
    return await finished;
  } catch (err) {
    console.warn('ChessVsBots interstitial could not be displayed', describeError(err));
    return false;
  } finally {
    clearTimeout(timer); settleAd = null; adBusy = false;
    void preloadAd();
  }
}
async function showPrivacyOptions() {
  if (!isNative) return;
  try { await AdMob.showPrivacyOptionsForm(); }
  catch (err) { purchaseStatus(T('ns_priv_unavail', 'Privacy options are not available yet.'), 'error'); }
  try {   // consent may have changed
    const info = await AdMob.requestConsentInfo();
    adConsentAllowed = info?.canRequestAds === true;
    privacyOptionsRequired = info?.privacyOptionsRequirementStatus === 'REQUIRED';
    if (adConsentAllowed && !enabled) void setupAds({ force: true });
  } catch (_) {}
  updatePurchaseUI();
}

// ── Haptics / status bar ──────────────────────────────────────────────────────
function vibrate(ms) {
  if (!isNative) { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} return; }
  try {
    const p = ms >= 200 ? Haptics.notification({ type: NotificationType.Error })
      : ms >= 100 ? Haptics.notification({ type: NotificationType.Success })
      : Haptics.impact({ style: ImpactStyle.Light });
    p.catch(() => {});
  } catch (_) {}
}
function setStatusBarStyle(dark) {
  if (!isNative) return;
  try { StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {}); } catch (_) {}
}

// Android Back button / gesture: the game closes a dialog or goes one screen back; on the main menu the app is minimised.
let backRegistered = false;
function registerBackButton() {
  if (!isNative || platform !== 'android' || backRegistered) return;
  backRegistered = true;
  try {
    App.addListener('backButton', () => {
      let handled = false;
      try { handled = typeof window.__cvbHandleBack === 'function' && window.__cvbHandleBack() === true; } catch (_) {}
      if (!handled) App.minimizeApp().catch(() => App.exitApp());
    }).catch(err => console.warn('ChessVsBots back button listener failed', describeError(err)));
  } catch (err) { console.warn('ChessVsBots back button listener failed', describeError(err)); }
}
registerBackButton();

async function initialize() {
  if (initialised) return;
  initialised = true;
  updatePurchaseUI();
  if (!isNative) { purchaseStatus(T('ns_web', 'Available in the installed mobile app after store setup.')); return; }
  retryButton()?.addEventListener('click', () => void refreshStore());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!storeAvailable && !hasRemovedAds) void refreshStore();
  });
  // Google Play: re-sync owned purchases first (also acknowledges a pending one).
  const androidRestore = platform === 'android'
    ? NativePurchases.restorePurchases().catch(err => console.warn('ChessVsBots Play restore at start failed', err))
    : Promise.resolve();
  purchaseCheckPromise = androidRestore.then(() => checkPurchases()).catch(err => console.warn('ChessVsBots purchase check incomplete', describeError(err)));
  void refreshStore();
}

// StoreKit / Google Play In-App Review. The operating system decides whether the dialog is shown (quota), so callers
// use it only at a few milestones; it never throws.
async function requestReview() {
  if (!isNative) return false;
  try { if (typeof InAppReview === 'undefined' || !InAppReview) return false; await InAppReview.requestReview(); return true; } catch (_) { return false; }
}

// Opens the native share sheet (title/text/url). Rejects if the user cancels - caller ignores that.
async function share(payload) {
  if (!isNative) throw new Error('share unavailable');
  await Share.share({ title: payload.title, text: payload.text, url: payload.url, dialogTitle: payload.title });
}

window.ChessNative = {
  share,
  requestReview,
  platform,
  openStore: async () => false,          // the in-app App Store sheet exists only on iOS
  isNative,
  initialize, refreshStore, refreshUI: updatePurchaseUI, purchaseRemoveAds, restorePurchases,
  hasRemovedAds: () => Promise.resolve(hasRemovedAds),
  showInterstitial, requestConsent, showPrivacyOptions,
  privacyOptionsRequired: () => Promise.resolve(privacyOptionsRequired),
  canRequestAds: () => Promise.resolve(adConsentAllowed),
  vibrate, setStatusBarStyle,
};
