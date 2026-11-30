# Тихий склон для Android

Сборка использует Node.js 20+, JDK 17, Android SDK Platform 36 и Build Tools 35.0.0. Укажите путь к Android SDK через `ANDROID_HOME` или `android/local.properties`.

## Проверочная сборка

Выполните из корня репозитория.

```sh
npm run build:android
cd android
./gradlew :app:assembleDebug
```

В PowerShell используйте `.\gradlew.bat :app:assembleDebug`. APK расположен в `app/build/outputs/apk/debug/app-debug.apk`. У проверочной сборки идентификатор `com.savokingi.quietslope.debug`. Для показа используется официальный тестовый блок Яндекса `demo-interstitial-yandex`.

## Сборка для RuStore

Перед сборкой заново выполните `npm run build:android` в корне. Укажите `YANDEX_INTERSTITIAL_AD_UNIT_ID` в переменной окружения или Gradle-свойстве. Используйте идентификатор полноэкранного блока из РСЯ формата `R-M-0000000-0`. Для подписи задайте четыре переменные окружения.

- `QUIET_SLOPE_KEYSTORE` — путь к хранилищу ключей.
- `QUIET_SLOPE_KEY_ALIAS` — псевдоним ключа.
- `QUIET_SLOPE_STORE_PASSWORD` — пароль хранилища.
- `QUIET_SLOPE_KEY_PASSWORD` — пароль ключа.

Храните ключ и пароли вне репозитория. Если все четыре переменные отсутствуют, Gradle создаёт неподписанные файлы. При частичном наборе переменных или тестовом рекламном блоке сборка завершится ошибкой.

```sh
cd android
./gradlew :app:assembleRelease :app:bundleRelease
```

Результаты находятся в `app/build/outputs/apk/release/` и `app/build/outputs/bundle/release/`. Идентификатор приложения `com.savokingi.quietslope`. Название версии берётся из корневого `package.json`. Для обновлений задавайте возрастающий `ANDROID_VERSION_CODE` через переменную окружения или Gradle-свойство. По умолчанию код версии `1`.

## Реклама и данные

Игра запускается из APK и сохраняет прогресс в локальном хранилище WebView. Нативный Yandex Mobile Ads SDK 8.7.1 обращается к сети для загрузки объявлений. Приложение передаёт SDK отрицательное значение согласия на персонализацию и отключает отслеживание местоположения. Манифест SDK добавляет разрешение `com.google.android.gms.permission.AD_ID`. В составе зависимостей SDK есть AppMetrica для его работы. Эти сведения следует учесть при заполнении карточки и политики конфиденциальности. [Версии в репозитории Яндекса](https://ads.maven.yandex.net/com/yandex/android/mobileads/maven-metadata.xml), [интеграция SDK](https://ads.yandex.com/helpcenter/ru/dev/android/quick-start), [полноэкранные объявления](https://ads.yandex.com/helpcenter/ru/dev/android/interstitial).

На устройстве проверьте первый запуск без сети, сохранение прогресса после закрытия, смену ориентации, паузу при сворачивании, системную кнопку «Назад» и показ тестового объявления между спусками. Закройте объявление и убедитесь, что управление возвращается в игру. Для диагностики используются сообщения `YandexAds` и `QuietSlopeAds` в Logcat.
