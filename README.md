<div align="center">

<img src="docs/shotlink.png" width="640" alt="Shotlink">

# Shotlink

**Press F12 in a game and the screenshot lands on your phone, in the Steam app.**

<a href="https://github.com/Ramix31/shotlink/stargazers"><img src="https://img.shields.io/github/stars/Ramix31/shotlink?style=for-the-badge&colorA=171a21&color=66c0f4&logo=github&logoColor=c7d5e0" alt="Stars"></a>
<a href="https://github.com/Ramix31/shotlink/releases/latest"><img src="https://img.shields.io/github/v/release/Ramix31/shotlink?style=for-the-badge&colorA=171a21&color=a4d007&label=release" alt="Release"></a>
<a href="https://github.com/Ramix31/shotlink/releases"><img src="https://img.shields.io/github/downloads/Ramix31/shotlink/total?style=for-the-badge&colorA=171a21&color=4c6b22" alt="Downloads"></a>
<img src="https://img.shields.io/badge/platform-Steam%20%7C%20Windows-1b2838?style=for-the-badge&colorA=171a21&logo=steam&logoColor=c7d5e0" alt="Platform: Steam | Windows">
<img src="https://img.shields.io/badge/Millennium-3-66c0f4?style=for-the-badge&colorA=171a21" alt="Millennium 3">

<br><br>

<a href="https://github.com/Ramix31/shotlink/releases/latest"><img src="https://img.shields.io/badge/download-latest%20release-a4d007?style=for-the-badge&colorA=4c6b22&logo=github&logoColor=white" height="40" alt="Download latest release"></a>
<a href="https://ko-fi.com/rahk_04"><img src="https://img.shields.io/badge/support-Ko--fi-FF5E5B?style=for-the-badge&colorA=171a21&logo=ko-fi&logoColor=white" height="40" alt="Support on Ko-fi"></a>

<br><br>

[English](#english) · [العربية](#arabic)

</div>

---

<a id="english"></a>

## ✨ Features

### Your screenshot, on your phone
Steam already has a "Send to phone" button, but you have to press it for every screenshot. Shotlink does it for you each time you take one.

![F12, then the screenshot, then your phone](docs/how.png)

<sub>Illustration.</sub>

### Lossless when you want it
Turn on **Save an uncompressed copy** in Steam's screenshot settings, keep AVIF off, and Shotlink sends the PNG. Otherwise it sends Steam's normal JPEG without compressing it again.

### Take as many as you like
Screenshots upload two at a time and the rest wait their turn. If your connection drops, Shotlink tries again up to three times: after 5 seconds, 30 seconds and 5 minutes.

### Games outside Steam too
Link the folder where another game or tool saves its screenshots, and new pictures there are sent the same way. Only pictures taken after you link it, while Steam is open, are sent. PNG, JPEG and WebP.

### One window for everything
The phone button at the top of Steam opens the Shotlink window: your latest pictures, a pause switch, games to skip and linked folders. If a picture could not be sent, press **Send again**.

### Send an old picture
Press **Choose a picture** in the Shotlink window and pick any PNG, JPG or WebP on your PC, however old. Nothing old is sent unless you pick it yourself.

### Updates inside Steam
When a new version is out, a red dot appears on the phone button at the top of Steam. Open the window and press **Update now**, then **Restart Steam**. Nothing is installed until you click. Every update is digitally signed, and the plugin refuses any file whose signature does not match.

## 🆕 What's new

- **1.2.2:** updates moved into the Shotlink window. A red dot on the phone button tells you when there is one.
- **1.2.1:** WebP pictures now arrive. Steam does not accept WebP, so Shotlink turns it into a PNG first, with no quality lost.
- **1.2.0:** send an old picture: pick any picture on your PC in the Shotlink window.
- **1.1.1:** damaged data no longer stops the plugin.
- **1.1.0:** folders outside Steam, the Shotlink window, Send again, pause, and unsent pictures continue after a restart.

Every version is on the [releases page](https://github.com/Ramix31/shotlink/releases).

## 📥 Install

1. Install [Millennium 3](https://steambrew.app/) and start Steam once.
2. Download **Shotlink-Setup.exe** from the [latest release](https://github.com/Ramix31/shotlink/releases/latest) and open it.
3. Press **Install**. It closes Steam, installs and enables the plugin, then opens Steam again.

<img src="docs/installer-en.png" width="420" alt="The Shotlink installer window">

The installer and the plugin are in Arabic if Windows has an Arabic keyboard, and in English otherwise.

The installer is not Authenticode-signed, so Windows may show an unknown publisher warning. Press **More info**, then **Run anyway**.

To remove the plugin, open **Shotlink-Setup.exe** again and press **Remove**.

<details>
<summary><b>Manual install (ZIP)</b></summary>

1. Install [Millennium 3](https://steambrew.app/), then close Steam completely.
2. Download the ZIP from the [latest release](https://github.com/Ramix31/shotlink/releases/latest) and extract it.
3. Copy the `shotlink` folder into `Steam/millennium/plugins`, so that you get `plugins/shotlink/plugin.json`.
4. Start Steam and enable **Shotlink** in Millennium's plugin settings.

</details>

## 🛠️ If a screenshot does not arrive

Not every picture is guaranteed to arrive. Shotlink depends on Steam and your connection, so your original always stays on your PC. If one is missing, try **Send again** in the Shotlink window, then check these:

- Check that Shotlink is enabled in Millennium, then restart Steam fully.
- Check that your phone is signed in to the same Steam account.
- Steam does not allow this for limited accounts, or for games that block uploads.
- Files over 100 MB are not sent.

Still stuck? [Open an issue](https://github.com/Ramix31/shotlink/issues/new) with the game's name and what you saw.

## 🔒 Privacy

- **Every** screenshot you take in Steam is uploaded to Valve's servers with your own account, the same way "Send to phone" does it, unless you pause sending or skip that game in the Shotlink window.
- If you link a folder, **every** new picture in it is sent too, even one that is not from a game.
- Steam also receives your PC's name. Hidden photo details such as location (EXIF, XMP, IPTC) are removed from JPEG, PNG and WebP pictures first (WebP becomes a PNG, because Steam does not accept WebP), and pictures from linked folders or picked by hand are sent without their file name.
- There is no server of ours in between, and nothing about you is sent to us. The names of sent Steam screenshots are kept in a log on your PC, and a small file there lists the pictures that are still waiting.
- The update check downloads one public file from GitHub, shortly after Steam starts and every 12 hours.

## ☕ Support

Shotlink is free. If you like it, you can buy me a coffee:

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/rahk_04)

## ⚠️ Disclaimer

- Shotlink and Millennium are unofficial and are not affiliated with Valve. Use them at your own risk.
- Most of the code was written with AI.

---

<a id="arabic"></a>

<div dir="rtl">

## بالعربي

إضافة **Shotlink** لـ Millennium: تصوّر بـ F12 وتوصلك الصورة على جوالك في تطبيق Steam.

![تضغط F12 وتوصل الصورة جوالك](docs/how.png)

### المميزات
- **إرسال تلقائي:** Steam فيه زر "إرسال إلى الهاتف"، بس لازم تضغطه لكل صورة. الإضافة تسويها عنك.
- **بدون ضغط إضافي:** فعّل حفظ نسخة غير مضغوطة من إعدادات الصور في Steam، وخل AVIF مقفل، وترسل لك PNG. غير كذا ترسل صورة Steam العادية بدون ما تضغطها مرة ثانية.
- **صوّر براحتك:** ترفع صورتين في نفس الوقت والباقي ينتظر دوره. ولو فصل النت تعيد المحاولة لين 3 مرات.
- **ألعاب برا Steam بعد:** اربط المجلد اللي تنحفظ فيه صورها، وكل صورة جديدة تنرسل لك. ما ينرسل إلا اللي يتصور بعد الربط وSteam مفتوح (PNG وJPEG وWebP).
- **كل شيء بنافذة وحدة:** زر الجوال فوق في Steam يفتح لك آخر صورك، والإيقاف المؤقت، والألعاب المستثناة، والمجلدات. ولو صورة ما انرسلت، اضغط **أعد الإرسال**.
- **أرسل صورة قديمة:** اضغط **اختر صورة** في نفس النافذة، واختر أي صورة PNG أو JPG أو WebP من جهازك مهما كان تاريخها. ما ينرسل شيء قديم إلا اللي تختاره بيدك.
- **التحديث من داخل Steam:** تطلع نقطة حمراء على زر الجوال فوق، تفتح النافذة وتضغط **حدّث الحين**، وبعدها **أعد تشغيل Steam**. ما يتثبت شيء إلا إذا ضغطت، وأي ملف ما عليه توقيعنا ينرفض.

### وش الجديد
- **1.2.2:** التحديث صار داخل نافذة Shotlink، ونقطة حمراء على زر الجوال تعلمك إذا فيه تحديث.
- **1.2.1:** صور WebP صارت توصل. Steam ما يقبل WebP، فالإضافة تحولها PNG قبل الإرسال بدون ما تنقص جودتها.
- **1.2.0:** أرسل صورة قديمة: اختر أي صورة من جهازك من نافذة Shotlink.
- **1.1.1:** البيانات التالفة ما عاد توقف الإضافة.
- **1.1.0:** مجلدات برا Steam، ونافذة Shotlink، وأعد الإرسال، والإيقاف المؤقت، والصور اللي ما انرسلت تكمل بعد إعادة التشغيل.

كل الإصدارات في [صفحة الإصدارات](https://github.com/Ramix31/shotlink/releases).

### طريقة التركيب
1. ثبّت [Millennium 3](https://steambrew.app/) وشغّل Steam مرة.
2. حمّل **Shotlink-Setup.exe** من [آخر إصدار](https://github.com/Ramix31/shotlink/releases/latest) وافتحه.
3. اضغط **تثبيت**. بيقفل Steam ويركّب الإضافة ويفعّلها ويفتحه من جديد.

<img src="docs/installer.png" width="420" alt="نافذة تثبيت Shotlink">

لو طلع تحذير ويندوز، اضغط More info ثم Run anyway، لأن الملف ما عليه شهادة ويندوز.

عشان تزيل الإضافة، افتح نفس البرنامج واضغط **إزالة**.

**التركيب اليدوي (ZIP):**
1. ثبّت Millennium 3 واقفل Steam بالكامل.
2. حمّل ملف ZIP من [آخر إصدار](https://github.com/Ramix31/shotlink/releases/latest) وفك ضغطه.
3. انقل مجلد `shotlink` إلى `Steam\millennium\plugins`.
4. شغّل Steam وفعّل **Shotlink** من إعدادات Millennium.

### ما وصلت الصورة؟
مو كل الصور مضمون توصل، لأن الإضافة تعتمد على Steam وعلى نتك. صورتك الأصلية تبقى على جهازك دايم. لو نقصتك صورة، جرب **أعد الإرسال** من نافذة Shotlink، وبعدها شيك على هذي:

- تأكد إن الإضافة مفعّلة في Millennium، ثم أعد تشغيل Steam.
- تأكد إن جوالك داخل بنفس حساب Steam.
- Steam ما يسمح بالإرسال للحسابات المحدودة، ولا للألعاب اللي تمنع الرفع.
- الملفات الأكبر من 100 ميجا ما تنرسل.

لو ما انحلت، [افتح مشكلة هنا](https://github.com/Ramix31/shotlink/issues/new) واكتب اسم اللعبة ووش صار معك.

### الخصوصية
- **كل** صورة تصورها في Steam تنرفع لسيرفرات Valve بحسابك، بنفس طريقة زر الإرسال، إلا إذا وقفت الإرسال أو استثنيت اللعبة من نافذة Shotlink.
- لو ربطت مجلد، **كل** صورة جديدة تنزل فيه تنرسل، حتى لو مو من لعبة.
- يوصل Steam اسم جهازك بعد. وتنحذف البيانات المخفية مثل الموقع (EXIF وXMP وIPTC) من صور JPEG وPNG وWebP قبل الإرسال (وWebP تتحول PNG لأن Steam ما يقبلها)، وصور المجلدات واللي تختارها بيدك تنرسل بدون اسم ملفها.
- ما فيه سيرفر لنا بالنص، وما يوصلنا عنك شيء. أسماء صور Steam المرسلة تنحفظ في سجل على جهازك بس، ومعه ملف صغير بالصور اللي تنتظر الإرسال.
- فحص التحديث يحمّل ملف عام من GitHub بعد تشغيل Steam وكل 12 ساعة.

إذا عجبتك الإضافة، تقدر تدعمني من <a href="https://ko-fi.com/rahk_04">Ko-fi</a>.

الإضافة و Millennium غير رسمية وما لها علاقة بـ Valve، فاستخدامها على مسؤوليتك. وأغلب الكود مكتوب بالذكاء الاصطناعي.

</div>
