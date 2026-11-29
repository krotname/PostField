# Выпуск и доставка

GitHub-hosted CI проверяет код и собирает пять ZIP (Chrome, Edge, Firefox, Opera, Safari) и исходники. Workflow GitHub Release выпускает неизменяемые assets с аттестацией только из main с успешным CI на том же SHA. Стабильный релиз вызывает Store delivery напрямую: события, созданные GITHUB_TOKEN, могут не запустить второй workflow. Независимый release.published и ручной запуск также поддерживаются. Повторный запуск читает журнал и не создаёт дубли.

Store delivery отдельно фиксирует два доверенных SHA с успешным CI main: исходники неизменяемого релиза и текущий код доставки. ZIP проверяются по исходному манифесту релиза; исправленные адаптеры и чтение журнала запускаются из закреплённого текущего SHA. Поэтому исправление пайплайна действует и на уже выпущенные версии, не меняя их архивы и контрольные суммы. Журнал принимает переносы строк LF и CRLF после редактирования в браузере.

| Магазин | API | Первый продукт | Готовность адаптера |
|---|---|---|---|
| Chrome | CWS v2, OAuth refresh | Существующий item PostField | Настроен; версия и policy status проверяются через fetchStatus |
| Edge | Update API 1.1, ApiKey | Существующий продукт PostField | Настроен; submission и публичная версия проверяются отдельно |
| Mozilla | AMO v5, короткий JWT | Существующий listed addon и custom license | Настроен; публикация — только listed/public точной версии |
| Opera | HTTP кабинета | Новый package | Заблокирован до проверки контракта |

Документация: [Chrome v2](https://developer.chrome.com/docs/webstore/api), [Edge API](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/api/using-addons-api), [AMO API](https://mozilla.github.io/addons-server/topics/api/addons.html), [Opera developer](https://dev.opera.com/extensions/). У Opera публичный opr.addons не является API публикации. Проверены маршруты официального клиента: `/api/file-upload/`, `/api/developer/packages/`, `/api/developer/package-versions/` и `submit_for_moderation/`, Accept `application/json; version=1.0`. OPTIONS подтверждает доступные методы. Новая HTTP-аутентификация и контракт ответов после загрузки ещё не проверены, поэтому OperaStore.ready() возвращает false. UI вместо API не запускается.

## Настройка один раз

1. Создать новые карточки PostField от Kreout; не использовать IDs и ключ PassField. Сохранить публикации, лицензию, privacy URL, скриншоты и инструкции модератору.
2. В GitHub Settings → Environments создать `chrome`, `edge`, `firefox`, `opera`, ограничить deployment основной веткой и новыми release tags. Секреты держать только в соответствующем environment.
3. Chrome vars: `CWS_PUBLISHER_ID`, `CWS_ITEM_ID`; secrets: `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` (scope chromewebstore).
4. Edge vars: `EDGE_PRODUCT_ID`; secrets: `EDGE_CLIENT_ID`, `EDGE_API_KEY` API 1.1. Первая версия должна быть опубликована через Partner Center: создание продукта этим API не поддерживается.
5. Firefox vars: `AMO_ADDON_ID=postfield@krot.name`, `AMO_LICENSE_CONFIGURED=true` после настройки custom license из LICENSE; secrets: `AMO_JWT_ISSUER`, `AMO_JWT_SECRET`. Метаданные первой listed карточки обязательны; последующие версии наследуют лицензию.
6. Для Opera сначала подтвердить фактический HTTP-контракт загрузки, отправки и readback в собственном авторизованном окне, реализовать адаптер и contract tests. До этого доставка сообщает requires_setup.

Ключ Geoapify пользователя не является секретом магазина. Общий ключ в пакеты не встраивается. PR CI секретов доставки не получает. Недостаточная настройка заканчивается requires_setup и ненулевым кодом, а не фиктивной публикацией.

Подтверждено 14.10.2026: все четыре environment созданы, Chrome OAuth и AMO JWT проверены настоящими HTTP-запросами. Новый Edge product a8f939c3-649a-476d-a638-660e09c8b742 существует в InDraft; privacy/support/homepage и single purpose сохранены и перечитаны. Не создавать второй draft. API1.1 ещё не прошёл update/upload с пакетом: сначала требуется первая публикация Partner Center. Непреодолённые условия: разрешённая регистрация Chrome ($5), выбор публичного имени общего AMO профиля krotname, первая listed карточка и custom license, свежая native HTTP auth Opera. Платежи и переименование не выполнялись. [Точный журнал настройки](https://github.com/krotname/PostField/issues/5) и [профиль](../PRODUCT_PROFILE.md). Изменение credentials не разрешает повтор неизвестного POST.

## Состояния и восстановление

Журнал — отдельная GitHub issue на магазин и tag, связанная с неизменяемыми version/SHA/digest. Перед POST сохраняется uploading/submitting. Потерянный ответ или сбой записи после POST переводит операцию в needs_readback: автоповтор запрещён. По расписанию needs_readback перепроверяется только чтением статуса магазина: доказанный pending_review/published/rejected записывается в журнал, иначе состояние не меняется. Полученный operation ID сохраняется; незавершённая проверка продолжается через API по расписанию 08:15/20:15 МСК. Создание следующей submission разрешено только после подтверждённой загрузки. Разные магазины работают независимо.

pending_review означает ожидание решения. Chrome published проверяется по точной версии и 100% rollout; AMO — по listed версии со статусом public. У Edge успешный operation подтверждает только создание submission: до проверки публичной карточки сохраняется pending_review. Временная утрата credentials не сбрасывает uploaded/pending_review и не удаляет operation IDs. Подписанный Firefox XPI получают через Mozilla Add-ons после публикации соответствующей версии; GitHub ZIP его не заменяет. Проверка статуса магазина не заменяет отдельную проверку установки в браузере. Текущие состояния конкретных версий: [checkpoint](release/CHECKPOINT.md) и журналы доставки.

Chrome поддерживает повторное чтение уже опубликованной версии по расписанию. `takenDown` переводит запись в rejected, `warned` — в needs_readback для проверки нарушения в кабинете; отсутствие нужной публичной версии тоже не считается успехом. После устранения предупреждения точная опубликованная версия может вернуться в published только по GET, без повторного upload или publish. Edge не использует эту проверку: его operation API не доказывает публичную доступность версии. В логи сбоев пишутся этап и разрешённый код ошибки (например, `store_http_400`); текст ответа, ключи и произвольные сообщения ошибок не выводятся.

Сетевой сбой или отсутствие credentials для ожидаемой проверки сохраняют прежний этап журнала, но итог текущей попытки — exit 1 и `Check failed` в summary. Историческое published не выдаётся за успешную свежую проверку. Само ожидание модерации и неизменный needs_readback без нового сбоя запроса не создают ошибку расписания.

`warned` в [CWS fetchStatus](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/fetchStatus) означает предупреждение о нарушении правил. Это отдельный признак от диалога браузера о доверии улучшенного Безопасного просмотра; публикация нового ZIP не гарантирует исчезновение такого диалога.

При needs_readback сопоставить конкретный package/version/operation в кабинете и API. Внести подтверждённый ID и этап в существующий журнал; не очищать журнал для обхода защиты. Отклонение исправлять новой версией, не заменять ZIP выпущенного релиза.

## Качество РФ

С 0.4.0 владелец разрешил стабильную доставку с предупреждением о возможных ошибках. Живые показатели публикуются отдельно и не блокируют релиз. Историческая цель ≥90% и ноль ошибок остаётся диагностической оценкой, а не release gate. [Измерения](evidence/RUSSIA_QUALITY.md). `POSTFIELD_PROVIDER=photon|geoapify|dadata npm run benchmark:ru` использует рабочий адаптер, независимый корпус и печатает агрегат с версией/SHA; для двух платных источников нужны личные ключи. Ненулевой код benchmark означает недостижение диагностической цели и не разрешает скрывать ошибки.

Независимый корпус 100 адресов, 40 регионов, максимум 9% измерен для Photon и Geoapify 22.10.2026. Исторические адреса и страницы источников, каталог исправлений и дубликаты по-прежнему отклоняются до запросов. Эти ограничения защищают измерение; живые показатели не подменяются offline-ответами.
