<h1 align="center">Markdown Workspace</h1>

<p align="center">
  <img src="../../src-tauri/icons/icon.png" width="96" alt="Логотип Markdown Workspace" />
</p>

<p align="center">
  <b>Локальный десктопный редактор Markdown</b> для macOS и Windows.<br/>
  Файл на диске — источник истины: без аккаунтов, без хранилища-«сейфа», без облачного замка.
</p>

<p align="center">
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/releases">Скачать бету</a> ·
  <a href="../user/ru/README.md">Документация</a> ·
  <a href="../user/ru/install.md">Установка</a> ·
  <a href="../user/ru/getting-started.md">Быстрый старт</a> ·
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/releases"><img alt="release" src="https://img.shields.io/github/v/release/aleksandrsafiullin/Markdown-Workspace?include_prereleases&style=flat&color=00bcd4&label=release&include_prereleases" /></a>
  <img alt="status" src="https://img.shields.io/badge/status-public%20beta-orange?style=flat" />
  <img alt="stack" src="https://img.shields.io/badge/Tauri%202-Rust%20%C2%B7%20React%2019-1a1a1a?style=flat" />
  <img alt="platforms" src="https://img.shields.io/badge/macOS%20%7C%20Windows-111111?style=flat" />
  <img alt="i18n" src="https://img.shields.io/badge/UI-6%20languages-00897b?style=flat" />
  <img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat" />
</p>

<p align="center"><a href="../../README.md">English</a> · <b>Русский</b></p>

<p align="center">
  <img src="../user/images/github-hero.png" alt="Markdown Workspace — локальный десктопный редактор Markdown для macOS и Windows, шесть языков интерфейса" width="100%" />
</p>

---

## Что это

Открывайте и редактируйте документы Markdown прямо в отформатированном виде. Для работы с разметкой включите панель исходного текста. Файлы остаются на вашем компьютере.

**Бета 0.1.0-beta.1** для Mac с чипом Apple и Windows x64. Установщик Windows **без цифровой подписи**. Система может показать предупреждение или заблокировать запуск.

[Скачать для macOS](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg) · [Скачать для Windows](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) · [Контрольные суммы](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1)

---

## Обзор интерфейса

Снято с живого приложения (тёмная тема).

<table>
<tr>
<td colspan="2" valign="top">
<a href="../user/images/tour-split.png"><img src="../user/images/tour-split.png" alt="Split: исходник CodeMirror слева, санитизированное GFM-превью справа" /></a><br/>
<sub><b>Split</b> — исходник и превью рядом. Outline, диагностика, панель форматирования.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="../user/images/tour-preview.png"><img src="../user/images/tour-preview.png" alt="Только превью: код, KaTeX, Mermaid, чеклист" /></a><br/>
<sub><b>Превью</b> — GFM, Shiki, KaTeX, Mermaid. Редактор можно спрятать.</sub>
</td>
<td width="50%" valign="top">
<a href="../user/images/tour-mermaid.png"><img src="../user/images/tour-mermaid.png" alt="Диаграмма Mermaid в превью с Copy/Save" /></a><br/>
<sub><b>Mermaid</b> — песочница, copy/save. На диске остаётся обычный Markdown.</sub>
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<a href="../user/images/tour-settings.png"><img src="../user/images/tour-settings.png" alt="Настройки: язык, подсказки у полей" /></a><br/>
<sub><b>Настройки</b> — EN · RU · AR · ES · FR · ZH, тема, редактор, превью, recovery. Справка по полям через <code>?</code>.</sub>
</td>
</tr>
</table>

---

## Зачем

- 🛡️ **Файл пользователя священен** — атомарные сохранения, fingerprint, без тихого overwrite
- 🏠 **Локально и приватно** — нет аккаунта и проприетарного формата
- 🤝 **Дружит с внешними инструментами** — Cursor, Git, терминальные редакторы
- 🔐 **Markdown недоверенный** — HTML санитизируется до DOM; KaTeX `trust: false`; Mermaid в песочнице
- 🛟 **Recovery** — снимки отдельно от настроек
- 🌐 **Шесть языков интерфейса, включая арабский с управлением справа налево**

---

## Возможности

<table>
<tr>
<td width="50%" valign="top">

**Превью / правка / оба**  
Файлы открываются в режиме просмотра. Выделите слово и нажмите кнопку жирного начертания дважды, чтобы применить и снять форматирование. Кнопка # показывает номера строк. Боковую панель можно свернуть.

**Редактор**  
CodeMirror 6, панель форматирования, подсветка несохранённого, вставка картинок, undo/redo.

**Превью**  
GFM, Shiki, KaTeX, Mermaid, GitHub alerts, свой CSS (по политике).

</td>
<td width="50%" valign="top">

**Воркспейс**  
Несколько корней, дерево, outline, вкладки, Quick Open, палитра, поиск.

**Безопасность данных**  
Ватчеры, трёхсторонний merge, Keep local / Accept disk, recovery при старте.

**Десктоп**  
Нативные меню, HTML-экспорт, печать/PDF, SVG, EN · RU · AR · ES · FR · ZH, светлая/тёмная/системная тема.

</td>
</tr>
</table>

**Не в GA:** облако, аккаунты, совместное редактирование, граф как в Obsidian, AI-чат в приложении, WYSIWYG без Markdown, Git-UI, MDX/React в превью.

---

## Быстрый старт

### Скачать бету

[Скачать для macOS](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg) · [Скачать для Windows](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) · [Контрольные суммы](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1)

Для Mac с чипом Apple требуется macOS 13 или новее. Приложение и DMG подписаны и прошли нотарификацию Apple. Установщик для Windows x64 распространяется без подписи. Обновления устанавливаются вручную.

Установка: [docs/user/ru/install.md](../user/ru/install.md).

### 🧑‍💻 Из исходников

Node.js **24.x** · pnpm **10.33.2** (Corepack) · Rust **stable** · macOS 13+ или Windows 10/11.

```bash
git clone https://github.com/aleksandrsafiullin/Markdown-Workspace.git
cd Markdown-Workspace
corepack enable
pnpm install
pnpm tauri:dev
```

Подробности: [docs/development.md](../development.md) (англ.). Первый запуск: [getting-started](../user/ru/getting-started.md).

---

## Документация

[Пользовательские гайды (RU)](../user/ru/README.md) · [English](../user/README.md) · [публичная область проекта](../public/PROJECT_SCOPE.md) · [лицензия продукта](../legal/PRODUCT_LICENSE.md)

[Публичная область проекта](../public/PROJECT_SCOPE.md) · [Ограничения](../public/KNOWN_LIMITATIONS.md) · [Участие](../../CONTRIBUTING.md) · [Поддержка](../../SUPPORT.md) · [Безопасность](../../SECURITY.md)

## Лицензия

Markdown Workspace распространяется по [лицензии Apache 2.0](../../LICENSE). Copyright 2026 Aleksandr Safiullin. Сторонние компоненты сохраняют собственные лицензии и уведомления: [`THIRD_PARTY_NOTICES.md`](../legal/THIRD_PARTY_NOTICES.md).

## Об авторе

Markdown Workspace создан Александром Сафиуллиным — консультантом по совершенствованию бизнеса и цифровой трансформации с более чем 11-летним опытом управления изменениями в металлургической, горнодобывающей и энергетической отраслях Восточной Европы, Центральной Азии, Индии и региона Ближнего Востока и Северной Африки. Подробнее: [GitHub](https://github.com/aleksandrsafiullin/Markdown-Workspace), [LinkedIn](https://www.linkedin.com/in/asafiullin/), [safiullin.pro](https://safiullin.pro/).
