# Chess vs Bots — реклами и „Премахни рекламите“ (само Android / Google Play)

- **Android (Google Play):** реклами на цял екран от Google AdMob — само между партиите (когато излизаш от картата
  с резултата), най-много веднъж на 4 минути. Преди първата реклама в ЕИП/UK/CH се показва формулярът за съгласие (Google UMP).
- **„Премахни рекламите“** — еднократна покупка в Google Play, продукт `com.chessvsbots.app.removeads`
  (Настройки → ⭐ Премахни рекламите; „Възстанови покупката“ е на същия екран).
- **iPhone / iPad:** без промяна — без реклами и без покупки (iOS пакетът се прави от `src/native-services.js`).
- Код: `src/native-services-android.js` (AdMob + Google Play Billing), `scripts/bundle-native.mjs` избира файла
  според `TARGET_PLATFORM`.
- Codemagic `chess-android-release`: `CVB_ADS_MODE: test` = тестови реклами на Google (за затворено тестване).
  За публичното пускане: `CVB_ADS_MODE: production` + собствените `ADMOB_ANDROID_APP_ID` и `ADMOB_ANDROID_INTERSTITIAL_ID` от AdMob.
- Политиката за поверителност (в приложението и `www/privacy.html`) е обновена с раздел за рекламите в Android версията.
