# Установка бета-версии

[Релиз 0.1.0-beta.1](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1) содержит установщики и список контрольных сумм `SHA256SUMS.txt`. Сверьте сумму SHA-256 с записью для скачанного файла. Она позволяет проверить целостность файла. Для первого знакомства используйте копию документа.

## macOS

1. Скачайте [DMG для Mac с чипом Apple](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg). Нужна macOS 13 или новее.
2. Откройте образ и перетащите **Markdown Workspace** в «Программы». Приложение и образ подписаны Developer ID и прошли нотарификацию Apple.
3. Запустите приложение и откройте файл Markdown. Если Gatekeeper блокирует запуск, проверьте источник файла и контрольную сумму. Оставьте защиту включённой.

## Windows

[Установщик для Windows x64](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) **без цифровой подписи**. Windows может показать сообщение о неизвестном издателе или заблокировать запуск. Оставьте системную защиту включённой. Если запуск разрешён, откройте EXE и следуйте инструкциям установщика.

Для проверки SHA-256 в папке загрузок выполните в PowerShell команду `Get-FileHash -Algorithm SHA256 .\Markdown-Workspace-Windows-x64-setup.exe`. Контрольная сумма не подтверждает личность издателя.

[Быстрый старт](getting-started.md) · [Обновления](updates.md)

## Запуск из исходников (разработка)

Для самостоятельной сборки скачайте исходники из GitHub.

**Нужно:** Node.js 24.x LTS · pnpm 10.33.2 (Corepack) · Rust stable · macOS или Windows 10/11. Подробнее: [docs/development.md](../../development.md).

```bash
git clone https://github.com/aleksandrsafiullin/Markdown-Workspace.git
cd Markdown-Workspace
corepack enable
pnpm install
pnpm tauri:dev
```

| Команда | Что получаете |
|---|---|
| `pnpm tauri:dev` | Полное desktop-приложение (диалоги, ФС, updater) — предпочтительно |
| `pnpm dev` | Только UI в браузере через Vite — без native I/O / «Открыть папку» / updater |

Перед вкладом в код:

```bash
pnpm validate
```

## После установки

Перейдите к [Быстрому старту](getting-started.md). О локальных данных: [Конфиденциальность](privacy.md).
