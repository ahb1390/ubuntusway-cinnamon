# Ubuntu Sway Cinnamon v2.0 (راهنمای فارسی)

بازسازی کامل و یکپارچهٔ تجربهٔ دسکتاپ **Ubuntu Sway Remix 26.04** روی **Linux Mint Cinnamon 6.8** (`ubuntusway-tiler@local`): شامل **پنل بالایی مشابه Waybar**، **منوی کامل و اسکرول‌پذیر برنامه‌ها مشابه `nwg-drawer`** (تمام برنامه‌های نصب‌شده + دسته‌بندی واقعی)، **راهنمای میانبرها (Cheatsheet)**، **تم یکپارچهٔ Yaru-Sway** و **موتور کامل مدیریت درختی پنجره‌ها**.

Cinnamon همچنان محیط دسکتاپ اصلی می‌ماند: System Tray واقعی (`systray` و `xapp-status`)، شبکه، صدا، باتری، اعلان‌ها، زبان (`us`/`ir`) و ساعت/تقویم روی **همان یک پنل بالایی** باقی می‌مانند. هیچ پنل تکراری، هیچ فورک Muffin، هیچ WM دوم و هیچ ابزار مخصوص Wayland (`wofi`/`fuzzel`/`nwg-drawer`) وجود ندارد.

## امکانات کامل دسکتاپ و Tiling

- **پنل بالایی واقعی مشابه Waybar (`panel.js`, `panelWidgets.js`):** انتقال `panel1` واقعی Cinnamon به بالا (`37px`، رنگ `#2f2f2f`، پیل‌های `#317b79`، فونت `Ubuntu`) با **پشتیبان‌گیری و بازگردانی کامل**:
  - دکمهٔ **Apps** برای بازکردن Grid کامل برنامه‌ها
  - **نشانگر Workspaceهای `1..10`** (فعال، دارای پنجره، Urgent، کلیک برای جابه‌جایی، اسکرول برای چرخش و همگام‌سازی فوری با صفحه‌کلید)
  - **عنوان پنجرهٔ فعال** به‌همراه برچسب چیدمان (`[H]`، `[V]`، `[T]`، `[S]`، `[FS]`، `[FLT]`، `[SP]`)
  - **نشانگر وسط پنل:** `RESIZE` و نشانگر کلیک‌پذیر Scratchpad (`SP: N`)
  - دکمهٔ **راهنما (`?`)**، **مصرف زندهٔ `CPU` و `MEM`** (از `/proc/stat` و `/proc/meminfo` با هشدار ≥70% و بحرانی ≥90%)، اپلت‌های واقعی Cinnamon (Tray، اعلان‌ها، کیبورد، شبکه، صدا، باتری، تقویم با فرمت Waybar `%e %b %H:%M`) و **دکمهٔ Power**.
- **Application Drawer کامل (`appCatalog.js`, `launcher.js`):**
  - استخراج **تمام** برنامه‌های قابل نمایش سیستم از `.desktop`ها (`Gio.AppInfo.get_all()`، رعایت `NoDisplay`/`Hidden` و حذف تکراری‌ها/نامعتبرها) — **بدون هیچ محدودیت ده‌تایی** (تأییدشده: **103 از 103 برنامه** روی سیستم فعلی!).
  - **تب‌های دسته‌بندی واقعی** بر پایهٔ `Categories=` استاندارد Freedesktop (`All`, `Favorites`, `Recent`, `Accessories`, `Development`, `Games`, `Graphics`, `Internet`, `Multimedia`, `Office`, `System`, `Settings`, `Other`).
  - نوار **برنامه‌های موردعلاقه (Favorites)**، **برنامه‌های اخیر (Recent)**، جست‌وجوی فوری فارسی/انگلیسی، اسکرول نرم، آیکون با fallback امن، پیمایش دوبعدی صفحه‌کلید (Arrows, `PageUp`/`PageDown`, `Ctrl+Tab` تغییر دسته، `Ctrl+F`/کلیک راست پین‌کردن، `Enter` اجرا، `Esc` پاک‌کردن/بستن) و نمایش **خطای واضح** در صورت شکست اجرا.
- **موتور کامل درختی و میانبرها:** `splith`/`splitv`/`tabbed`/`stacked`، Autotiling هیبرید دقیق Ubuntu Sway (فرد خودکار / زوج دستی)، `H/J/K/L` و کلیدهای جهت‌دار با alias فارسی و `Alt+Shift` تعویض زبان، **Resize Mode** مدال با کلیدکد فیزیکی (`10px` و `+/-` گپ `5px`)، Scratchpad چندپنجره‌ای، ۱۰ Workspace (`focus_after_move = false`)، Switcher اسکرول‌پذیر بدون سقف (`Super+P`)، `Alt+Tab` فوری urgent/LRU، Cheatsheet (`Super+?`)، منوی خروج (`Super+Shift+E`)، تشخیص خودکار ترمینال پیش‌فرض سیستم (با ارسال CWD در صورت پشتیبانی) و قوانین کامل `30-applications-defaults.conf`.
- **پشتیبان‌گیری اتمی (`backup.js`):** شامل تمام کلیدهای `gsettings`، `panels-enabled`، `panels-height`، `panel-zone-icon-sizes`، `enabled-applets`، `xkb-options`، میانبرهای متداخل و فایل‌های spice (`grouped-window-list`, `notifications`, `network`, `calendar`).

## نصب، غیرفعال‌سازی و بازیابی اضطراری

## محیط رسمی پشتیبانی‌شده

- **سیستم‌عامل:** Linux Mint `27` (نشست `X11`)
- **دسکتاپ و WM:** Cinnamon `6.8.x` (تأییدشده روی `6.8.7`) و Muffin `6.8.x` (تأییدشده روی `6.8.9`)
- سایر توزیع‌ها، نشست‌های Wayland و نسخه‌های آزمایش‌نشده توسط `install.sh` متوقف می‌شوند (مگر با `--force`).

## وابستگی‌ها

- **الزامی (به‌صورت پیش‌فرض روی نصب استاندارد Linux Mint 27 Cinnamon موجود است):** `cinnamon`، `muffin`، `cjs`، `python3` (فقط stdlib)، `gsettings`، `gdbus`
- **اختیاری (بستهٔ `x11-utils`):** `xprop` برای حذف titlebarهای SSD در X11.
- **هیچ بستهٔ اضافی `apt`، `pip` یا `npm` لازم نیست.** تمام واردات جاوااسکریپت از کتابخانه‌های استاندارد Cinnamon استفاده می‌کنند (`Clutter`, `Cinnamon`, `Gio`, `GLib`, `Gtk`, `Meta`, `St`).

## نصب از فایل ZIP، به‌روزرسانی، غیرفعال‌سازی و حذف

```bash
unzip ubuntusway-cinnamon-2.0.0.zip
cd ubuntusway-cinnamon-2.0.0
./install.sh --check               # بررسی Linux Mint 27، Cinnamon، Muffin، X11 و وابستگی‌ها
./install.sh --copy --enable       # کپی تمام ۲۶ فایل اجرایی در پوشهٔ افزونه‌ها و فعال‌سازی
```

- **فعال‌سازی جداگانه:** دستور `./install.sh --enable` روی نصب قبلی (`--copy` یا `--symlink`) بدون تغییر نوع نصب آن را فعال می‌کند.
- **به‌روزرسانی روی نسخهٔ قبلی:** نسخهٔ جدید را استخراج کرده و `./install.sh --copy` را اجرا کنید، سپس **`Alt+F2` → `r` → `Enter`** بزنید. فایل پشتیبان اصلی Cinnamon (`backup.json`) و تنظیمات شخصی افزونه حفظ می‌شوند.
- **حالت توسعه‌دهنده (symlink):** `./install.sh --symlink --enable`.
- **بررسی وضعیت:** `./install.sh --status`.
- **غیرفعال‌سازی و بازگردانی تنظیمات:** `./install.sh --disable` (سپس `Alt+F2` → `r` → `Enter`).
- **حذف کامل و بازگردانی snapshot:**
  ```bash
  ~/.local/share/cinnamon/extensions/ubuntusway-tiler@local/install.sh --uninstall
  ```
  (چون در حالت `--copy` خود `install.sh` نیز در پوشهٔ افزونه کپی می‌شود، حذف حتی پس از پاک‌کردن پوشهٔ ZIP استخراج‌شده کار می‌کند.)

**بازیابی اضطراری از TTY (`Ctrl+Alt+F3`):**
```bash
~/.local/share/cinnamon/extensions/ubuntusway-tiler@local/install.sh --uninstall
DISPLAY=:0 nohup cinnamon --replace >/dev/null 2>&1 &
```

## راهنمای سریع استفاده با مثال

۱. **اجرای برنامه‌ها با صفحه‌کلید:** کلید **`Super + D`** را بزنید تا Grid کامل و اسکرول‌پذیر برنامه‌ها باز شود؛ مثلاً `calculator` تایپ کنید یا با کلیدهای جهت‌دار و `Ctrl+Tab` (تعویض دسته‌بندی) حرکت کنید و با **`Enter`** اجرا کنید (`Ctrl+F` برنامه را در Favorites پین می‌کند؛ `Esc` ابتدا جست‌وجو را پاک می‌کند و بار دوم منو را می‌بندد).
۲. **چیدمان کاشی‌وار پنجره‌ها:** در Workspaceهای فرد (`1,3,5,7,9`) با **`Super + Enter`** ترمینال و با **`Super + D`** برنامه‌های دیگر را باز کنید تا تقسیم هوشمند خودکار انجام شود. در Workspaceهای زوج (`2,4,6,8,10`) جهت تقسیم را دستی با **`Super + B`** (افقی) یا **`Super + V`** (عمودی) انتخاب کنید.
۳. **جابه‌جایی فوکوس و انتقال پنجره (در هر دو زبان US و فارسی):** با **`Super + H/J/K/L`** یا **`Super + Arrows`** فوکوس را جابه‌جا کنید؛ با **`Super + Shift + H/J/K/L`** یا **`Super + Shift + Arrows`** پنجرهٔ فعال را منتقل کنید (فوکوس روی همان پنجره حفظ می‌شود). تعویض زبان با **`Alt + Shift`** انجام می‌شود.
۴. **تغییر اندازه و گپ:** کلید **`Super + R`** را بزنید، با `H/J/K/L` یا جهت‌دارها گام `10px` تغییر اندازه بدهید (یا با `+`/`-` گپ داخلی را `5px` تغییر دهید) و با **`Enter`** یا **`Esc`** خارج شوید.
۵. **Tabbed، Stacked و Scratchpad:** برای تب‌بندی **`Super + W`** و برای چیدمان لایه‌ای **`Super + S`** بزنید. با **`Super + Shift + -`** پنجره را به Scratchpad بفرستید و با **`Super + -`** نمایش/پنهان کنید.
۶. **Workspaceها و ابزارها:** **`Super + 1..0`** تعویض Workspace، **`Super + Shift + 1..0`** انتقال پنجره بدون تغییر فوکوس (`focus_after_move = false`)، **`Super + Tab`** بازگشت به Workspace قبلی، **`Super + N`** رفتن به Workspace خالی، **`Super + P`** سوئیچر اسکرول‌پذیر پنجره‌ها، **`Super + ?`** راهنمای میانبرها و **`Super + Shift + E`** منوی خروج با تأیید.

## اجرای تست‌های خودکار

```bash
cjs tests/test_tree.js
cjs tests/test_layout_workspaces.js
cjs tests/test_rules.js
cjs tests/test_app_catalog.js
```

مستندات دیگر: [README.md](README.md) · [KEYBINDINGS.md](KEYBINDINGS.md) · [SETTINGS.md](SETTINGS.md) · [LIMITATIONS.md](LIMITATIONS.md)
