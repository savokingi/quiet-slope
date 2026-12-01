# Snowboard Xtreme для Android

Сборка использует Node.js 20+, JDK 17, Android SDK Platform 36 и Build Tools 35.0.0. Укажите путь к Android SDK через `ANDROID_HOME` или `android/local.properties`.

## Проверочная сборка

Выполните из корня репозитория.

```sh
npm run build:android
cd android
./gradlew :app:assembleDebug :app:lintDebug
```

В PowerShell замените `./gradlew` на `.\gradlew.bat`. Установочный APK расположен в `app/build/outputs/apk/debug/app-debug.apk`. Идентификатор приложения `com.savokingi.quietslope.debug`. В этой сборке используется официальный тестовый блок Яндекса `demo-interstitial-yandex`.

## Сборка для RuStore

Перед сборкой выполните `npm run build:android` в корне. Релиз использует рабочий блок РСЯ `R-M-20552492-1`. Его можно переопределить через переменную окружения `YANDEX_INTERSTITIAL_AD_UNIT_ID` или одноимённое Gradle-свойство. Значение должно быть идентификатором блока из РСЯ формата `R-M-0000000-0`.

```sh
cd android
./gradlew :app:assembleRelease :app:bundleRelease :app:lintRelease
```

Идентификатор релизной сборки `com.savokingi.quietslope`. Имя версии берётся из корневого `package.json`. Код версии по умолчанию `2`. Для следующих обновлений задавайте возрастающий `ANDROID_VERSION_CODE` через переменную окружения или Gradle-свойство.

Без настроек подписи Gradle создаёт `app/build/outputs/apk/release/app-release-unsigned.apk` и `app/build/outputs/bundle/release/app-release.aab`. GitHub Actions сохраняет эти файлы в артефакте `snowboard-xtreme-android-release-unsigned`. Перед загрузкой в RuStore требуется релизная подпись. Для подписанной сборки задайте четыре переменные окружения.

- `QUIET_SLOPE_KEYSTORE` — путь к хранилищу ключей.
- `QUIET_SLOPE_KEY_ALIAS` — псевдоним ключа.
- `QUIET_SLOPE_STORE_PASSWORD` — пароль хранилища.
- `QUIET_SLOPE_KEY_PASSWORD` — пароль ключа.

Храните ключ и пароли вне репозитория. При частичном наборе переменных или тестовом рекламном блоке релизная сборка завершится ошибкой.

## Реклама и данные

Игра запускается из APK и сохраняет прогресс в локальном хранилище WebView. Нативный Yandex Mobile Ads SDK 8.7.1 обращается к сети для загрузки объявлений. Приложение передаёт SDK отрицательное значение согласия на персонализацию и отключает отслеживание местоположения. Манифест SDK добавляет разрешение `com.google.android.gms.permission.AD_ID`. В составе зависимостей SDK есть AppMetrica для его работы. Эти сведения следует учесть при заполнении карточки и политики конфиденциальности. [Версии в репозитории Яндекса](https://ads.maven.yandex.net/com/yandex/android/mobileads/maven-metadata.xml), [интеграция SDK](https://ads.yandex.com/helpcenter/ru/dev/android/quick-start), [полноэкранные объявления](https://ads.yandex.com/helpcenter/ru/dev/android/interstitial).

На устройстве проверьте первый запуск без сети, сохранение прогресса после закрытия, смену ориентации, паузу при сворачивании, системную кнопку «Назад» и показ тестового объявления между спусками. Закройте объявление и убедитесь, что управление возвращается в игру. Для диагностики используются сообщения `YandexAds` и `QuietSlopeAds` в Logcat.
