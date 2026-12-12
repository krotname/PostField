# Safari на macOS

Цель `safari` входит в `npm run build`. Она сохраняет Manifest V3, фоновый service worker и разрешения `activeTab`, `scripting`, `storage`, исключает `minimum_chrome_version` и неподдерживаемый Packager ключ `options_ui.open_in_tab`. Настройки открываются обычной страницей расширения.

## Сборка

Нужны macOS, Xcode с `xcrun safari-web-extension-packager`, Node.js и npm. Текущий сценарий собирает приложение для Apple Silicon. Проверенная среда: macOS 27.2.1, Safari 27.2, Xcode 27.2, Node.js 24.22.3.

```sh
npm ci
npm run check
npm run package:safari
```

Результаты:

- `dist/safari/` — ресурсы WebExtension;
- `artifacts/postfield-0.5.0-safari.zip` — архив ресурсов;
- `dist/safari-native/PostField/PostField.xcodeproj` — сгенерированный проект;
- `dist/safari-derived-data/Build/Products/Debug/PostField.app` — приложение с расширением.

Версия приложения и вложенного расширения берётся из `package.json`. Команда пересоздаёт сгенерированный проект, собирает его с подписью ad hoc и проверяет подпись. Браузерная сборка ориентирована на Safari 17.4, deployment target приложения — macOS 14.4; проверка на минимальных версиях пока не выполнялась.

## Локальная установка и проверка

1. Скопируйте `PostField.app` в папку приложений и запустите один раз.
2. В Safari разрешите неподписанные расширения в настройках разработчика, затем включите «PostField — почтовый индекс» в настройках расширений.
3. Предоставьте доступ только к тестовому сайту. Используйте искусственную форму с публичным адресом и выбранным источником индекса.
4. Проверьте заполнение пустого индекса, сохранение ручного индекса и сброс результата при изменении адреса.

Safari может отклонять автоматизированное включение расширений. Сборка и регистрация приложения не подтверждают выполнение сценария в браузере.

Подпись ad hoc подходит для локальной разработки. Подписанная дистрибуция и App Store требуют отдельного профиля выпуска; эта команда ничего не подаёт в магазины.

## Проверка 18 ноября 2026 года

На MacBook прошёл `npm run check`: типы, границы модулей, 333 теста, сборка и проверка пакетов. Для Safari сначала зафиксированы RED отсутствующей цели и RED неподдерживаемого `open_in_tab`, затем GREEN 11 проверок манифеста. Packager завершился без предупреждений, Xcode собрал приложение и `codesign` подтвердил подпись. Версии приложения и расширения — 0.5.0. Браузерный смок ожидает включения расширения в Safari.

## Статический content script в Safari

Safari не запускает content script, зарегистрированный через `scripting.registerContentScripts`, на обычных загрузках страниц: после выдачи согласия и разрешений страница оставалась без интерфейса, пока не нажать «Заполнить сейчас» в попапе. Поэтому для цели `safari` манифест объявляет `content_scripts` статически; `content.js` сам запрашивает `CONTEXT` и работает только при согласии и выданном разрешении. Остальные цели сохраняют динамическую регистрацию.

Проверено 10.12.2026 на macOS 27.2.1, Safari 27.2: до исправления интерфейс появлялся только после нажатия «Заполнить сейчас» в попапе; после пересборки с статическим `content_scripts`, выдачи разрешения сайту и перезагрузки страницы кнопка «Заполнить сейчас» и подсказки индекса появляются сами.

## Публикация в App Store

Проверенный 12.12.2026 порядок для macOS-приложения с вложенным расширением Safari. Отдельного скрипта в репозитории нет: сборка выполняется на Mac с Xcode, ниже — последовательность, которая прошла загрузку в App Store Connect.

1. Соберите проект из `dist/safari-native` с настройками App Store: `CODE_SIGN_STYLE=Manual`, `CODE_SIGN_IDENTITY=3rd Party Mac Developer Application`, профили `MAC_APP_STORE` для приложения и расширения, `INFOPLIST_KEY_LSApplicationCategoryType=public.app-category.utilities`.
2. Экспортируйте пакет: `xcodebuild -exportArchive -exportOptionsPlist ExportOptions.plist`, где `method=app-store-connect`, `signingCertificate` = `3rd Party Mac Developer Application`, `installerSigningCertificate` = `3rd Party Mac Developer Installer` и `provisioningProfiles` содержит UUID профилей обоих идентификаторов. Ключ установщика должен лежать в доступной связке ключей, иначе экспорт падает с «No signing certificate "Mac Installer Distribution" found».
3. Загрузите: `xcrun altool --upload-app -f PostField.pkg -t macos --apiKey <id> --apiIssuer <issuer>`.

Ошибки валидации, которые уже встречались:

- `90242` — в `Info.plist` нет `LSApplicationCategoryType`; исправляется ключом `INFOPLIST_KEY_LSApplicationCategoryType` (в этой сборке — `public.app-category.utilities`).
- `90862` — описание расширения в `extension/_locales/<locale>/messages.json` длиннее 112 символов; лимит проверяет `tests/build/messages.test.mjs`.

Версия продукта в App Store берётся из настроек проекта (`MARKETING_VERSION`), а не из `package.json`: при сборке архива без явного `MARKETING_VERSION` получается 1.0.0-версия проекта.
