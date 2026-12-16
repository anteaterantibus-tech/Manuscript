# Манускрипт / Manuscript

**Русский** · [English](#english)

«Манускрипт» — приложение для письма в стиле печатной машинки: листы A4, проекты с обложками, экспорт в PDF, темы оформления, симуляция освещения, шаблоны под разные виды текста, русский и английский интерфейс. Работает в браузере, на ПК (Windows, Electron) и на Android (APK).

Веб-презентация проекта: `presentation/index.html` — откройте в браузере, листается стрелками, пробелом или свайпом.

## Скачать

Готовые сборки — в разделе [Releases](https://github.com/anteaterantibus-tech/Manuscript/releases/latest) (версия 1.3.3):

| Платформа | Файл | Размер | Как запустить |
|---|---|---|---|
| **Windows 10/11 x64** | `Manuscript-Setup-1.3.3-x64.exe` | ≈ 117,4 МБ | Запустите установщик. Установка в профиль пользователя (без прав администратора), ярлыки на рабочем столе и в меню «Пуск». |
| **Windows 10/11 x64 (портативная)** | `Manuscript-1.3.3-windows-x64.zip` | ≈ 156,7 МБ | Распакуйте архив и запустите `Manuscript\Manuscript.exe` — установка не требуется. |
| **Android 7.0+** | `Manuscript-1.3.3-android.apk` | ≈ 1,7 МБ | Разрешите установку из неизвестных источников и откройте APK. |

В сборках нет предустановленного сервера, токенов и пользовательских проектов. Установщик Windows без коммерческой подписи кода, поэтому SmartScreen может показать предупреждение. При удалении программы данные в профиле пользователя сохраняются. На Android при переходе с версии 1.2.0 удалите старую версию (у неё была другая подпись), дальше обновления 1.3.x ставятся поверх с сохранением данных; приложение само сообщит о новых релизах.

## Возможности

- **Проекты и обложки** — создание проектов, название, своя или готовая обложка, статус проекта печатью поверх обложки: `НОВЫЙ`, `В РАБОТЕ`, `НА ПАУЗЕ`, `ЗАКОНЧЕН`.
- **Шаблоны при создании** — выбираются один раз при создании проекта и задают структуру страницы и шрифт:
  - **Свободный** — исходный стиль приложения: Courier, крупный жирный шрифт с «дрожанием» литер, синяя линейка с полем.
  - **Книга** — рукопись: 12 pt, поля 1 дюйм, двойной интервал, абзацный отступ 0,5 дюйма.
  - **Сценарий** — Courier 12 pt, слева 1,5″, остальные поля 1″, одинарный интервал, без линеек.
  - **Заметка** — компактный шрифт, линейка с полем слева, полуторный интервал.
  - **Стихи** — 12 pt, поля 1 дюйм, построчно, одинарный интервал, без линеек.
- **Печать и вёрстка** — A4-лист «выезжает» из машинки; текст не переносится сам на следующий лист, редактирование идёт только в рамках выбранного листа. «Вытащить лист» убирает текущий лист в левую панель и вставляет новый чистый лист; клик по миниатюре открывает старый лист в машинку, корзина/крестик удаляет лист, Ctrl+A выделяет текст текущего листа. Шрифт и линейка настраиваются индивидуально для каждого проекта.
- **Экспорт PDF** — весь документ (обложка + все листы), на Android сохраняется в `Загрузки/Manuscript`, на ПК скачивается браузером/Electron.
- **Пометки на полях** — 8 стикеров: `!`, `?`, `★`, `✓`, `♥`, `⚑`, `⚡`, `☺`.
- **Оформление** — 6 тем (Мастерская, Ночная смена, Библиотека, Светлая студия, Сепия, Киберпанк — неон и ультрасовременная машинка), влияющих на всё приложение; симуляция освещения (день, лампа, ночник, яркость).
- **Интерфейс** — русский/английский, часы, таймер, звук печати и колокольчика.
- **Клавиатура** — физическая и экранная; `Ctrl+Enter` — вытащить лист. В режиме эмуляции печатной машинки `Backspace` зачёркивает исправления, `Shift+Backspace` удаляет символ, `Ctrl+Backspace` — слово; колокольчик звенит при переходе на новую строку.
- **Орфография** — встроенная офлайн-проверка русского и английского (словари Hunspell, `nspell`), подчёркивание ошибок и варианты замены по правому клику или тапу на слово; отключается в «Настройках печати».
- **Обновления** — при запуске и по кнопке «Проверить обновления» в настройках приложение сверяет версию с последним релизом в GitHub Releases, сообщает о новой версии и предлагает скачать подходящий файл: установщик Windows, APK для Android или страницу релиза.
- **Звуки** — настоящие записи (CC0, см. `sounds/LICENSES.md`): удары клавиш печатной машинки, возврат каретки, колокольчик, шелест бумаги при выборе листа и вылете листа, звук смятой и выброшенной бумаги при удалении листа.

## Структура репозитория

```
index.html, styles.css, app.js    веб-версия (общий интерфейс)
fonts.css, fonts/                 шрифты
server.js                         локальный сервер и сервер синхронизации
desktop/                          ПК-версия на Electron (main.js, package.json, сборка)
android/                          исходники APK (WebView + нативный мост)
Manuscript.apk                    готовая сборка для Android (debug-подпись, для установки вручную)
```

## Запуск и сборка

### Веб-версия

```bash
node server.js
# открыть http://127.0.0.1:4123/
```

### ПК (Windows, Electron)

Нужен Node.js 18+.

```powershell
cd desktop
npm install
npm start            # запуск
npm run package      # портативная сборка dist\Manuscript-win32-x64\Manuscript.exe
npm run installer    # установщик NSIS dist-installer\Manuscript-Setup-1.2.0-x64.exe
```

Или из корня репозитория: `powershell -ExecutionPolicy Bypass -File desktop\build-pc.ps1` (после `npm install` в `desktop/`; скрипт копирует веб-файлы в `desktop/`, после чего доступна команда `npm run installer`).

ПК-приложение поднимает локальный сервер на `127.0.0.1:4123`, данные хранит в профиле пользователя (`userData/data`), а не в папке программы.

### Android (APK)

Поддерживается Android 7.0+ (API 24+), альбомная и портретная ориентация; рекомендуется обновлённый Android System WebView из Play Store. Нужны JDK 11+, Python 3 и Android SDK (build-tools и платформа `android-12`). Укажите путь к SDK через `ANDROID_SDK_ROOT` или `ANDROID_HOME` (либо положите SDK в `android-sdk/`). На Android 7–9 PDF сохраняется в папку приложения `Android/data/ru.mashinka.typewriter/files/Download/Manuscript`, на Android 10+ — в `Загрузки/Manuscript`.

```powershell
powershell -ExecutionPolicy Bypass -File android\build.ps1
```

Сборка без Gradle: `aapt2` → `javac` → `d8` → `zipalign` → `apksigner`. Результат — `Manuscript.apk` в корне. Готовая debug-сборка уже лежит в репозитории; для публикации в магазин подпишите APK своим ключом.

## Синхронизация между устройствами

**В репозитории нет настроенного сервера и чужих адресов/кодов.** По умолчанию синхронизация выключена: все данные хранятся только на устройстве (в браузере/WebView — `localStorage`, на ПК — в локальном сервере Electron). Чтобы синхронизировать устройства, поднимите собственный сервер из `server.js`.

### Как это работает

1. **Свой сервер.** Запустите `server.js` на любом компьютере/VPS с Node.js:

   ```bash
   MASHINKA_TOKEN=XXXX-XXXX MASHINKA_DATA_DIR=/var/lib/manuscript node server.js
   ```

   - `MASHINKA_TOKEN` — код доступа; если не задан, сервер сгенерирует код сам и покажет его в логе (и в `data/sync-token.txt`).
   - `MASHINKA_DATA_DIR` — папка для `projects.json`.
   - Для доступа из интернета поставьте сервер за HTTPS-обратный прокси (nginx/Caddy); без HTTPS код передаётся открыто.
2. **Настройка клиента.** На экране проектов откройте «Синхронизация», укажите адрес сервера и код доступа и нажмите «Сохранить и синхронизировать». Адрес и код хранятся только в `localStorage` устройства. Там же видно состояние синхронизации и можно её отключить.
3. **ПК как сервер для планшета.** ПК-версия поднимает локальный сервер и в окне «Синхронизация» показывает свой адрес в локальной сети и код — их можно ввести на планшете, чтобы синхронизироваться по Wi‑Fi без внешнего сервера.
4. **Обмен данными.** Клиент отправляет `POST /api/sync` с телом `{ "projects": [...], "deleted": {...} }` и заголовком `X-Mashinka-Token` (или параметром `?token=`). Сервер объединяет присланное состояние со своим файлом и возвращает общее состояние:
   - для каждого проекта побеждает версия с более новым `updatedAt`;
   - удаления хранятся как «надгробия» (`deleted`: `id → время удаления`), чтобы удалённый проект не вернулся с другого устройства;
   - ответ сервера клиент также сливает по правилу «новее — главнее», не затирая свои более свежие правки.
5. **Когда запускается синхронизация.** При старте приложения, после сохранения правок (с задержкой ~0,9 с), при возврате фокуса на окно, при выходе из проекта (`navigator.sendBeacon`) и каждые 15 секунд, пока приложение открыто. В Android-приложении запросы идут через нативный мост `AndroidBridge.startSync/pollSync` (`HttpURLConnection`), потому что `fetch` из `file://` в WebView ограничен.
6. **Локальное хранилище.** Веб-версия и ПК дополнительно сохраняют состояние на локальный сервер (`/api/sync`), поэтому правки не теряются между сессиями; Android хранит проекты в `localStorage` WebView и синхронизирует их с вашим сервером.
7. **Приватность.** Приложение не отправляет данные на сторонние сервисы и не содержит телеметрии; наружу что-то уходит только на указанный вами сервер синхронизации.

### Несколько пользователей на одном сервере

Сервер поддерживает несколько независимых пользователей: у каждого свой код доступа и своя папка с проектами, чужие данные не видны и не смешиваются. Прежний одиночный режим (`MASHINKA_TOKEN` + `data/projects.json`) продолжает работать — это «основной» пользователь.

Включение мультипользовательского режима:

```bash
MASHINKA_ADMIN_TOKEN=<секрет администратора> \
MASHINKA_TOKEN=<код основного пользователя> \
MASHINKA_DATA_DIR=/data \
node server.js
```

- `MASHINKA_ADMIN_TOKEN` включает админ-API `POST /api/admin/users` (заголовок `X-Mashinka-Admin: <секрет>`), который создаёт нового пользователя и возвращает его личный код вида `XXXX-XXXX`.
- Пользователи хранятся в `data/users.json`, проекты каждого — в `data/users/<id>/projects.json`.
- `GET /api/admin/users` (с тем же админ-заголовком) показывает список пользователей без кодов.
- При синхронизации клиент, как и раньше, передаёт свой код в `X-Mashinka-Token`; сервер по коду определяет, с каким файлом работать. Без кода с внешнего адреса доступа нет; локальный запрос с самого сервера (`127.0.0.1`) по-прежнему работает с данными основного пользователя.
- Коды генерируются криптографически стойким генератором случайных чисел; готовый код можно передать пользователю любым удобным способом.
- Админ-API (заголовок `X-Mashinka-Admin: <секрет>`):
  - `POST /api/admin/users` с телом `{ "name": "Иван" }` — создать пользователя, в ответе его код `XXXX-XXXX`;
  - `GET /api/admin/status` — состояние сервера: аптайм, число пользователей, проектов и надгробий, память, время;
  - `GET /api/admin/sync-status` — проекты, удалённые записи и время последней синхронизации по каждому пользователю;
  - `DELETE /api/admin/users/<id>?confirm=1` — удалить пользователя вместе с его проектами (безвозвратно).

## Приватность данных

- В исходниках и сборке нет предустановленного сервера, токенов и пользовательских данных.
- Проекты и настройки создаются и хранятся локально; синхронизация — только с вашим сервером.
- PDF сохраняется локально (на Android — в `Загрузки/Manuscript`).

## English

**Manuscript** is a typewriter-style writing app: A4 sheets rising out of a typewriter, projects with covers, PDF export, design themes, lighting simulation, writing templates, and a Russian/English interface. It runs in the browser, on Windows (Electron) and on Android (APK).

Web presentation: `presentation/index.html` — open it in a browser and navigate with arrow keys, Space or swipe.

### Download

Ready-to-use builds are available in [Releases](https://github.com/anteaterantibus-tech/Manuscript/releases/latest) (version 1.3.3):

| Platform | File | Size | How to run |
|---|---|---|---|
| **Windows 10/11 x64** | `Manuscript-Setup-1.3.3-x64.exe` | ≈ 117.4 MB | Run the installer. It installs per user (no administrator rights required) and creates Desktop and Start Menu shortcuts. |
| **Windows 10/11 x64 (portable)** | `Manuscript-1.3.3-windows-x64.zip` | ≈ 156.7 MB | Unzip the archive and run `Manuscript\Manuscript.exe` — no installation needed. |
| **Android 7.0+** | `Manuscript-1.3.3-android.apk` | ≈ 1.7 MB | Allow installs from unknown sources and open the APK. |

The builds contain no preconfigured server, tokens or user projects. The Windows installer is not commercially code-signed, so SmartScreen may show a warning. Uninstalling the app keeps your data in the user profile. On Android, uninstall version 1.2.0 first when upgrading (it used a different signing key); later 1.3.x updates install over the top and keep your data, and the app itself will report new releases.

### Features

- **Projects and covers** — create projects, set a title, upload or pick a cover, and stamp a project status on the cover: `NEW`, `IN PROGRESS`, `ON HOLD`, `FINISHED` (Russian UI: `НОВЫЙ`, `В РАБОТЕ`, `НА ПАУЗЕ`, `ЗАКОНЧЕН`).
- **Templates chosen at creation** — selected once when creating a project; they define page structure and type:
  - **Free** — the original app style: Courier, larger bold type with shaky letters, blue ruled lines and a margin line.
  - **Book** — manuscript: 12 pt, 1-inch margins, double spacing, 0.5-inch paragraph indent.
  - **Screenplay** — Courier 12 pt, 1.5″ left margin, 1″ other margins, single spacing, no rules.
  - **Note** — compact type, ruled lines with a left margin, 1.5 line spacing.
  - **Poetry** — 12 pt, 1-inch margins, line breaks preserved, single spacing, no rules.
- **Writing and layout** — a sheet rises from the typewriter; text never flows onto the next sheet automatically, and editing stays within the selected sheet. “Pull sheet” moves the current sheet to the left panel and inserts a fresh blank sheet; clicking a thumbnail opens an older sheet in the machine. Delete via trash/cross, `Ctrl+A` selects the text of the current sheet. Font and ruler settings are stored per project.
- **PDF export** — the whole document (cover + all sheets); on Android it is saved to `Downloads/Manuscript`, on PC it is downloaded by the browser/Electron.
- **Margin pins** — 8 sticker types: `!`, `?`, `★`, `✓`, `♥`, `⚑`, `⚡`, `☺`.
- **Appearance** — 6 themes (Workshop, Night Shift, Library, Light Studio, Sepia, Cyberpunk — neon and an ultra-modern typewriter) applied to the whole app; plus lighting simulation (daylight, desk lamp, night light, intensity slider).
- **Interface** — Russian/English, clock, timer, typing and bell sounds.
- **Keyboard** — physical and on-screen; `Ctrl+Enter` pulls the sheet. In typewriter emulation mode `Backspace` strikes corrections through, `Shift+Backspace` deletes a character and `Ctrl+Backspace` deletes a word; the bell rings when moving to a new line.
- **Spell check** — built-in offline Russian and English checking (Hunspell dictionaries, `nspell`), underlines mistakes and offers replacements on right-click or tap; can be disabled in Print settings.
- **Updates** — on startup and via the “Check for updates” button in settings, the app compares its version with the latest GitHub Release, reports a new version and offers the matching download: Windows installer, Android APK or the release page.
- **Sounds** — real recordings (CC0, see `sounds/LICENSES.md`): typewriter key strikes, carriage return, margin bell, paper rustle when picking or ejecting a sheet, and crumpling/throwing paper when deleting a sheet.

### Repository layout

```
index.html, styles.css, app.js   web version (shared UI)
fonts.css, fonts/                bundled fonts
server.js                        local server and sync server
desktop/                         Windows Electron app (main.js, package.json, build script)
android/                         APK sources (WebView + native bridge)
Manuscript.apk                   prebuilt Android APK (debug-signed, for manual sideload)
```

### Run and build

**Web:**

```bash
node server.js
# open http://127.0.0.1:4123/
```

**Windows desktop (Electron, Node.js 18+):**

```powershell
cd desktop
npm install
npm start            # run
npm run package      # portable build dist\Manuscript-win32-x64\Manuscript.exe
npm run installer    # NSIS installer dist-installer\Manuscript-Setup-1.2.0-x64.exe
```

Or from the repo root: `powershell -ExecutionPolicy Bypass -File desktop\build-pc.ps1` (after `npm install` in `desktop/`; it copies the web files into `desktop/`, after which `npm run installer` is available). The desktop app starts a local server on `127.0.0.1:4123` and stores data in the user profile (`userData/data`), not next to the executable.

**Android (APK):** supports Android 7.0+ (API 24+), landscape and portrait orientation; an up-to-date Android System WebView from Play Store is recommended. Requires JDK 11+, Python 3 and Android SDK (build-tools and platform `android-12`). Set `ANDROID_SDK_ROOT` or `ANDROID_HOME` (or place the SDK in `android-sdk/`), then run:

```powershell
powershell -ExecutionPolicy Bypass -File android\build.ps1
```

The build uses `aapt2` → `javac` → `d8` → `zipalign` → `apksigner` without Gradle and produces `Manuscript.apk` in the repo root. A prebuilt debug-signed APK is included for sideloading; sign with your own key for store distribution.

### Synchronization

**No server, address or access code is configured in this repository.** Sync is disabled by default: all data stays on the device (`localStorage` in browser/WebView, the local Electron server on PC). To sync devices, host your own server with the included `server.js`.

1. **Your own server.** Run `server.js` with Node.js:

   ```bash
   MASHINKA_TOKEN=XXXX-XXXX MASHINKA_DATA_DIR=/var/lib/manuscript node server.js
   ```

   `MASHINKA_TOKEN` is the access code (if omitted, the server generates one and prints it; it is also stored in `data/sync-token.txt`). `MASHINKA_DATA_DIR` is the directory for `projects.json`. For internet access put it behind an HTTPS reverse proxy (nginx/Caddy); without HTTPS the code travels in plain text.
2. **Client setup.** On the projects screen open **Sync**, enter the server address and access code, then click **Save and sync**. Both are stored only in the device's `localStorage`. The same dialog shows sync status and lets you disable sync.
3. **PC as a server for a tablet.** The desktop app exposes its local server and shows its LAN address and access code in the Sync dialog; enter them on the tablet to sync over Wi‑Fi without any external server.
4. **Data exchange.** The client sends `POST /api/sync` with `{ "projects": [...], "deleted": {...} }` and the `X-Mashinka-Token` header (or `?token=`). The server merges the incoming state with its own file and returns the merged state:
   - for each project, the version with the newer `updatedAt` wins;
   - deletions are kept as tombstones (`deleted`: `id → deletion time`) so a deleted project is not resurrected by another device;
   - the client merges the response with the same "newer wins" rule and never overwrites its own newer edits.
5. **Triggers.** Sync runs at app startup, after edits are saved (~0.9 s debounce), when the window regains focus, when leaving a project (`navigator.sendBeacon`), and every 15 seconds while the app is open. On Android requests go through the native `AndroidBridge.startSync/pollSync` bridge (`HttpURLConnection`) because `fetch` from `file://` is restricted in WebView.
6. **Local persistence.** Web and desktop also persist state to the local server (`/api/sync`); Android stores projects in WebView `localStorage` and syncs them with your server.
7. **Privacy.** The app sends nothing to third-party services and includes no telemetry; data leaves the device only to the sync server you configure.

### Multiple users on one server

One server can host several independent users: each has a personal access code and a separate projects folder, and nobody sees or merges other users' projects. The original single-user mode (`MASHINKA_TOKEN` + `data/projects.json`) keeps working as the "main" user.

Enable multi-user mode:

```bash
MASHINKA_ADMIN_TOKEN=<admin secret> \
MASHINKA_TOKEN=<main user's code> \
MASHINKA_DATA_DIR=/data \
node server.js
```

- `MASHINKA_ADMIN_TOKEN` enables the admin API `POST /api/admin/users` (header `X-Mashinka-Admin: <secret>`), which creates a new user and returns a personal code like `XXXX-XXXX`.
- Users are stored in `data/users.json`; each user's projects live in `data/users/<id>/projects.json`.
- `GET /api/admin/users` (same admin header) lists users without their codes.
- Clients keep sending their code in `X-Mashinka-Token`; the server picks the matching data file. No code from a remote address means no access; loopback requests (`127.0.0.1`) still map to the main user as before.
- Codes are generated with a cryptographically strong random generator; pass the code to the user any way you like.
- Admin API (header `X-Mashinka-Admin: <secret>`):
  - `POST /api/admin/users` with `{ "name": "Ivan" }` — create a user and return their code `XXXX-XXXX`;
  - `GET /api/admin/status` — server state: uptime, users, projects and tombstones count, memory, time;
  - `GET /api/admin/sync-status` — projects, tombstones and last sync time per user;
  - `DELETE /api/admin/users/<id>?confirm=1` — delete a user together with their projects (permanently).

### Data privacy

- No preconfigured server, tokens or user data exist in the sources or the build.
- Projects and settings are stored locally; sync works only with your own server.
- PDFs are saved locally (on Android 10+ — in `Downloads/Manuscript`; on Android 7–9 — in the app folder `Android/data/ru.mashinka.typewriter/files/Download/Manuscript`).
