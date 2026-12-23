<!-- Translated from README.md at fa836f79e8fedab2ecdf7ba10147efc01945f565. -->

<div align="center" dir="rtl">

<img src="../../build/banners/en-5fc4c7252d.jpg" alt="Arroxy. الصق رابطًا، أو تصفّح فحسب. رابط ملصق لفيديو ضمن قائمة تشغيل، مع خيار تنزيل الفيديو وحده أو قائمة التشغيل كاملة، وبجانبه «استكشاف» على صفحة قناة" width="1200">

# Arroxy

برنامج مجاني ومفتوح المصدر للتنزيل من YouTube وآلاف المواقع الأخرى، مع متصفح مدمج وسطر أوامر. يعمل على Windows وmacOS وLinux.

**الصق رابطًا، أو اطلب من وكيل الذكاء الاصطناعي:** Claude أو Codex أو VS Code أو LM Studio أو غيرها. [اربط وكيلك في دقيقة ←](#agent)

[**↓ تثبيت Arroxy**](#install) &nbsp;·&nbsp; [**الموقع الإلكتروني**](https://arroxy.com)

<p>
<a href="#use"><img src="ar/way-paste-dark.webp" alt="الصق رابطًا: رابط فيديو من قائمة تشغيل في Arroxy، مع خيار تنزيل الفيديو وحده أو قائمة التشغيل كاملة" width="415"></a>
<a href="#agent"><img src="ar/way-ask-dark.webp" alt="اطلب من وكيلك: طلب لتنزيل ثلاثة أفلام، وردّ الوكيل بعد أن نزّلها Arroxy" width="415"></a>
</p>

<p>
  <kbd>يعمل مع وكلاء الذكاء الاصطناعي</kbd>
  <kbd>متصفح مدمج</kbd>
  <kbd>تسجيل الدخول إلى حساباتك</kbd>
  <kbd>حتى 8K</kbd>
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <kbd>صوت Dolby</kbd>
  <kbd>جزء من فيديو</kbd>
  <kbd>قوائم التشغيل والقنوات</kbd>
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <kbd>الترجمة</kbd>
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <kbd>سطر الأوامر</kbd>
  <kbd>آلاف المواقع</kbd>
</p>

**اقرأ بلغة أخرى:** <span dir="ltr">[Deutsch](README.de.md)</span> · <span dir="ltr">[English](../../README.md)</span> · <span dir="ltr">[Español](README.es.md)</span> · <span dir="ltr">[Français](README.fr.md)</span> · <span dir="ltr">[Italiano](README.it.md)</span> · <span dir="ltr">[Nederlands](README.nl.md)</span> · <span dir="ltr">[Polski](README.pl.md)</span> · <span dir="ltr">[Português (Brasil)](README.pt.md)</span> · <span dir="ltr">[Türkçe](README.tr.md)</span> · <span dir="ltr">**العربية**</span> · <span dir="ltr">[Русский](README.ru.md)</span> · <span dir="ltr">[Українська](README.uk.md)</span> · <span dir="ltr">[简体中文](README.zh.md)</span> · <span dir="ltr">[繁體中文](README.zh-Hant.md)</span> · <span dir="ltr">[日本語](README.ja.md)</span> · <span dir="ltr">[한국어](README.ko.md)</span>

[التشغيل الأول على Windows](#windows-first-launch) · [التشغيل الأول على Linux](#linux-first-launch) · [التحقق من الملف](#check)

[![الإصدار](https://img.shields.io/github/v/release/Arroxy/arroxy?label=Release&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![الترخيص](https://img.shields.io/badge/licence-AGPL--3.0--or--later-blue)](../../LICENSE) ![اللغات](https://img.shields.io/badge/languages-16-blue)

بلا إعلانات، وبلا حساب، وبلا نسخة مدفوعة، وبلا حدود للاستخدام.

[![Discord](https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white) **انضم إلى مجتمع Discord**](https://discord.gg/ueGvXwQH8y)

إذا كان Arroxy يوفّر وقتك، فنجمة ⭐ منك تساعد غيرك على العثور عليه.

</div>

<div dir="rtl">

فيديو وموسيقى وغيرهما، من كل موقع في قائمتَي [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) و[gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md). الصق رابطًا لتحصل على الملف المناسب، أو تصفّح داخل التطبيق ونزّل الصفحة المفتوحة أمامك.

## المحتويات

- [✨ ما يمكنك فعله](#features)
- [📥 التثبيت](#install)
- [🚀 الاستخدام](#use)
- [🤖 اطلب من وكيل الذكاء الاصطناعي](#agent)
- [🗺 ميزات قادمة](#coming)
- [🔒 الخصوصية](#privacy)
- [💬 المساعدة والملاحظات](#help)
- [🤝 المساهمة](#contributing)
- [📜 الشروط](#terms)
- [⚖ الترخيص](#licence)
- [⭐ تطوّر عدد النجوم](#star-history)

## <a id="features"></a>✨ ما يمكنك فعله

<ul dir="rtl">
<li>

**الصق رابطًا واحصل على الملف.** يحدّد Arroxy خيارات مناسبة نيابةً عنك، فلا يحتاج التنزيل المعتاد إلى ضبط أي شيء. وكل خيار على بُعد نقرة واحدة متى أردته.

<p>
<img src="ar/several-dark.webp" alt="أربعة روابط ملصقة دفعة واحدة: أربعة فيديوهات من قناة جرى الاستعلام عنها وتحديدها، وملف تعريف واحد للجميع، وزر «تنزيل 4»">
</p>


</li>
<li>

**تصفّح داخل التطبيق.** «استكشاف» متصفح مدمج: انتقل إلى أي صفحة ونزّلها بنقرة واحدة.

<p>
<img src="ar/explore-dark.webp" alt="«استكشاف» على صفحة فيديوهات إحدى القنوات، وزر «تنزيل» بجانب العنوان">
</p>


</li>
<li>

**سجّل الدخول مرة واحدة** لتنزيل ما يستطيع حسابك مشاهدته، مثل الفيديوهات الخاصة. يمكن أن يأخذ Arroxy تسجيل الدخول من متصفح تستخدمه، أو من ملف يضم ملفات تعريف الارتباط (cookies)، أو من «استكشاف». قد يقيّد الموقع الحساب الذي يُكثر من التنزيل أو يحظره، لذا فإن تسجيل الدخول بحساب احتياطي أكثر أمانًا.

</li>
<li>

**احفظ ما تفضّله في ملف تعريف**: فيديو أو صوت فقط، والجودة، والتنسيق، والمجلد. اختر ملف تعريف لكل تنزيل، أو اضبط إعداداتك الافتراضية.

<p>
<img src="ar/profiles-dark.webp" alt="قائمة اختيار ملف التعريف في شريط الإضافة: ملفات تعريف الفيديو، وبعضها لأجهزة التلفزيون، وتغييرات لمرة واحدة لهذا التنزيل فقط">
</p>

<p>
<img src="ar/editor-dark.webp" alt="ملف التعريف «فيديو 1080p» في «ملفات التعريف»: المجلد، وما يتم تنزيله، وأعلى جودة، ولغات الترجمة، مع بيان مصدر كل قيمة">
</p>


</li>
<li>

**نزّل جزءًا من فيديو**، أو اختر الفيديوهات التي تريدها من قائمة تشغيل أو قناة.

<p>
<img src="ar/part-dark.webp" alt="دورة رسم تسأل عن الجزء المطلوب تنزيله: فصولها على خط زمني وفي قائمة، أو وقتا بداية ونهاية يمكن كتابتهما">
</p>

<p>
<img src="ar/list-dark.webp" alt="قائمة تشغيل تسأل عن الفيديوهات المطلوبة منها: خمسة دروس محددة، وملف تعريف واحد للجميع، وزر «تنزيل 5 فيديوهات»">
</p>

<p>
<img src="ar/perItem-dark.webp" alt="قائمة التشغيل نفسها مع ملف تعريف مختلف لبعضها: الدرس الأول بملف «فيديو 4K»، ودرسان بملف «الصوت فقط»، والبقية بملف «فيديو 1080p»">
</p>


</li>
<li>

**القرار لك دائمًا.** أوقف التنزيلات مؤقتًا أو استأنفها أو أعد محاولتها. وعندما يحتاج تنزيل إلى قرار منك، كاختيار الجودة، يسألك وينتظر.

<p>
<img src="ar/quality-dark.webp" alt="تنزيل يسأل عن الجودة: كل الأحجام التي يوفّرها الموقع حسب الدقة وبرنامج الترميز، بنطاقَي SDR وHDR، مع تمييز ما يختاره ملف التعريف">
</p>

<p>
<img src="ar/sound-dark.webp" alt="تنزيل يسأل عن الصوت المطلوب، بسبع لغات والإنجليزية هي الأصلية، مع معدل البت والحجم لكل مسار، وعن الترجمة المطلوبة، وهي من إعداد أشخاص باثنتي عشرة لغة">
</p>

<p>
<img src="ar/dolby-dark.webp" alt="حفل موسيقي يسأل عن الصوت المطلوب: مسارات Opus وAAC وDolby Digital Plus وDolby Digital">
</p>


</li>
<li>

**استخدمه من سطر الأوامر**، أو من نص برمجي، أو من الطرفية التي يعمل فيها وكيل ذكاء اصطناعي، بالتنزيلات نفسها والخيارات نفسها المتاحة في التطبيق.

</li>
<li>

**دع وكيل الذكاء الاصطناعي يستخدم Arroxy.** اطلب ما تريد بكلماتك من Claude أو Codex أو وكيل آخر، فينزّل محتوى الروابط وقوائم التشغيل عبر Arroxy، ويتابع التنزيلات حتى تُحفظ الملفات. ويمكنه إيقاف التنزيلات مؤقتًا أو إعادة محاولتها: راجع [اطلب من وكيل الذكاء الاصطناعي](#agent).

</li>
</ul>

### كل ما يقدّمه Arroxy

<details open>
<summary><strong>🆕 الجديد منذ Arroxy 0.7</strong></summary>

<ul dir="rtl">
<li>

**الصور والمنشورات**، لا الفيديو والصوت فقط: انضم gallery-dl إلى yt-dlp، فأصبح التنزيل ممكنًا أيضًا من مواقع الصور والمعارض ومنشورات مواقع التواصل. وإذا تعذّرت قراءة رابط على إحدى أداتَي التنزيل، يأتي دور الأخرى.

</li>
<li>

**ملفات مرتّبة لخادم الوسائط لديك**: اختر نوع المكتبة (الموسيقى أو البودكاست أو المسلسلات والبرامج أو الأفلام أو الدورات التدريبية أو القنوات وغيرها)، فيُحفظ كل تنزيل في مجلده الخاص وبأسماء مناسبة، مثل <code dir="ltr">Artist/Album/03 Title</code>، مع ملفات معلومات <code dir="ltr">.nfo</code> وأغلفة إن أردت.

<p>
<img src="ar/library-dark.webp" alt="مكان حفظ ملفات «الصوت فقط» عندما يكون نوع المكتبة «الموسيقى»: مجلد ألبوم من اسم الفنان والألبوم، واسم ملف من رقم المقطوعة وعنوانها، ومثال على الناتج: An artist/An album/03 A track">
</p>


</li>
<li>

**برنامج الترميز الذي تريده، حتى إن لم يوفّره الموقع**: اختر AV1 أو VP9 أو H.264 أو H.265، وفعّل **التحويل عند عدم توفره في الموقع** ليحوّل Arroxy الملف بعد التنزيل إلى H.264 أو H.265 أو AV1، على بطاقة الرسومات متى أمكن. وملفات التعريف المخصّصة لأجهزة التلفزيون وللمشاركة تفعل ذلك من البداية.

**لفيديو واحد، من «الاختيار أولاً»:** اختر برنامج الترميز وفعّل التحويل، وكل حجم لا يوفّره الموقع بالترميز المختار يظهر معه اسم الترميز الذي سيحوّله Arroxy منه.

<p>
<img src="ar/convert-dark.webp" alt="خيارات فيديو واحد: برنامج الترميز H.265، و«التحويل إلى H.265 عند عدم توفّره على الموقع» مفعّل، فكل حجم ملف H.265، وعلى بطاقته «محوّل من AV1» أو «محوّل من VP9»">
</p>

<details>
<summary><strong>اضبطه مرة واحدة، في ملف التعريف أو في الإعدادات</strong></summary>

**في ملف التعريف:** لكل التنزيلات التي تستخدمه.

<p>
<img src="ar/codec-dark.webp" alt="خيارات الصورة في ملف التعريف «فيديو 1080p»: برنامج ترميز الفيديو H.265، و«التحويل عند عدم توفره في الموقع» مفعّل، وجودة التحويل وسرعته">
</p>

**في الإعدادات › التنزيلات:** لكل التنزيلات، ما لم يحدّد ملف التعريف غير ذلك.

<p>
<img src="ar/encoding-dark.webp" alt="خيارات الصورة لكل التنزيلات في الإعدادات › التنزيلات: برنامج ترميز الفيديو H.265، و«التحويل عند عدم توفره في الموقع» مفعّل، وجودة التحويل وسرعته">
</p>

</details>


</li>
<li>

**عدة لغات صوتية في ملف واحد**، لكل منها مسارها؛ والافتراضي هو لغتك، وإلا فاللغة الأصلية. ويتجاوز Arroxy المسارات المدبلجة بالذكاء الاصطناعي ومسارات الوصف الصوتي ما لم تطلبها.

</li>
<li>

**فيديو ضمن قائمة**: يسألك Arroxy هل تريد هذا الفيديو فقط أم القائمة كاملة.

</li>
<li>

**تصفية القوائم**: احتفظ فقط بما يقع ضمن نطاق من التواريخ أو المدد أو الأحجام، أو بلغة معيّنة، واستبعد البث المباشر أو اقتصر عليه، أو خذ فقط أول العناصر التي ليست لديك بعد.

<p>
<img src="ar/filters-dark.webp" alt="سؤال قائمة تشغيل وخيارات القائمة مفتوحة: المدة، والتاريخ، والمشاهدات، وعلامات تبويب القناة، والأجزاء المطلوب الاحتفاظ بها، والحجم">
</p>


</li>
<li>

**ملف تعريف محفوظ لكل موقع**، مثل «الصوت فقط» لموقع موسيقى.

</li>
<li>

**تسجيل دخول تحدّده لكل موقع**: من أين يأتي (ملف تعريف في المتصفح، أو ملف يضم ملفات تعريف الارتباط، أو «استكشاف»)، ومتى يُستخدم: فقط عندما يتطلّبه الموقع، أو أيضًا للحصول على ملف أفضل، أو لكل تنزيل.

<p>
<img src="ar/sites-dark.webp" alt="«المواقع»، وفيها ثلاثة مواقع مضبوطة: YouTube بتسجيل دخول من «استكشاف» يُستخدم أيضًا للحصول على ملف أفضل، وInstagram بملف التعريف «الصور»، وTikTok بملف التعريف «للمشاركة»">
</p>


</li>
<li>

**تنزيلات تنتظر ثم تتابع من تلقاء نفسها**: عند عودة الاتصال، أو عند صدور فيديو لم يُنشر بعد.

</li>
<li>

**قسّم التنزيل إلى فصول**، كل فصل في ملف مرقّم، واحتفظ بالملف الكامل أيضًا إن أردت.

</li>
<li>

**«المنتهية» حسب الموقع**: تصفّح ما نزّلته حسب الموقع الذي جاء منه، وأعد تنزيل ما تشاء منه.

</li>
<li>

**أدواتك الخاصة**: استخدم نسختك من yt-dlp أو gallery-dl أو FFmpeg بدلًا من التي يثبّتها Arroxy.

<p>
<img src="ar/tools-dark.webp" alt="الأدوات التي يستخدمها Arroxy: ‏yt-dlp وgallery-dl وFFmpeg، مع «استخدام ملف خاص بك» لكل منها، وخانة لمفتاح Tumblr الخاص بك">
</p>


</li>
<li>

**سطر الأوامر <code dir="ltr">arroxy</code>**: راجع [الاستخدام](#use).

</li>
<li>

**وكيل الذكاء الاصطناعي عبر MCP**: اربط Claude أو Codex أو VS Code أو LM Studio أو وكيلًا آخر من شاشة **الوكلاء**، ثم اطلب منه التنزيل أو متابعة التنزيلات أو حل مشكلاتها نيابةً عنك: راجع [اطلب من وكيل الذكاء الاصطناعي](#agent).

</li>
<li>

**هل تنتقل من Arroxy 0.7؟** ينقل Arroxy إعداداتك وملفات التعريف، وأنت تختار ما يُنقل، ويكتفي بقراءة القديمة دون تغييرها؛ كما يوضّح لك كيفية الرجوع إلى الإصدار السابق.

</li>
</ul>

</details>

<details open>
<summary><strong>⚡ كل يوم</strong></summary>

<ul dir="rtl">
<li>

**نزّل من أي تطبيق.** انسخ رابطًا واضغط Ctrl+Shift+D (‎⇧⌘D على Mac)، فينزّله Arroxy دون فتح نافذته. يمكنك تغيير المفاتيح؛ وإن كان سطح المكتب لديك لا يسمح باختصار كهذا، فالصق الرابط في Arroxy.

<p>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="hotkey-light.webp">
  <img src="hotkey-dark.webp" alt="اختصار التنزيل، Ctrl+Shift+D على Windows وLinux أو Shift+Cmd+D على macOS، بجانب التنزيل الذي بدأه في «التنزيلات»">
</picture>
</p>


</li>
<li>

**الروابط المنسوخة تنتظرك.** الرابط الذي تنسخه في تطبيق آخر يوضع في خانة التنزيلات الجديدة، جاهزًا للاستعلام عنه، مع زر «تراجع».

</li>
<li>

**الصق في أي مكان** من النافذة بالضغط على Ctrl+V (‎⌘V على Mac)، أو الصق أي نص في **روابط متعددة**، أو أفلِت فيها ملف <code dir="ltr">.txt</code> أو <code dir="ltr">.csv</code> أو <code dir="ltr">.html</code> أو ملف إشارات مرجعية: تُجمَّع الروابط حسب الموقع، وتلغي أنت تحديد ما لا تريده.

</li>
<li>

**يواصل العمل بعد إغلاق النافذة**، من علبة النظام (شريط القوائم على Mac) إن توفّرت في سطح المكتب لديك، ويمكن أن يُفتح عند تسجيل الدخول إلى الكمبيوتر.

</li>
<li>

**لا يضيع شيء عند الإنهاء أو التحديث**: تتوقف التنزيلات مؤقتًا وتُستأنف عند التشغيل التالي.

</li>
<li>

**الإشعارات** عندما يحتاج تنزيل إلى إجراء منك.

</li>
</ul>

</details>

<details>
<summary><strong>🧭 استكشاف</strong></summary>

- تصفّح YouTube أو أي موقع داخل Arroxy، ونزّل الفيديو أو القائمة أو القناة المفتوحة أمامك بملف التعريف الذي تستخدمه؛ ويتيح السهم بجانب **تنزيل** اختيار ملف تعريف آخر.
- انقر بزر الفأرة الأيمن على رابط في الصفحة لتنزيله.
- يفتح شريط العنوان عناوين الويب أو يبحث، بمحرّك البحث الذي تختاره.
- اعرض ملفات تعريف الارتباط في «استكشاف» حسب الموقع، واحذف ما تريد منها.
- **حظر الإعلانات** في الصفحات بنقرة واحدة (غير مفعّل في البداية).
- ما تنزّله الصفحة نفسها يمر عبر Arroxy إلى مجلداتك، ويتبع «استكشاف» إعداد الاتصال في Arroxy.
- صفحة بداية تضم المواقع التي تنزّل منها أكثر من غيرها.

</details>

<details>
<summary><strong>🎞 الجودة والتنسيقات</strong></summary>

- جودة تصل إلى 8K، بأعلى معدل إطارات، وHDR إن كنت تفضّله.
- **اختيار الجودة**: كل الأحجام المتوفرة للفيديو، حسب الدقة وبرنامج الترميز، بنطاقَي SDR وHDR، مع تمييز ما يختاره ملف التعريف، و**لماذا هذا الاختيار؟** لمعرفة سبب اختياره.
- تنسيقات MP4 أو MKV أو WebM، دون تحويل عندما يوفّر الموقع برنامج الترميز المطلوب.
- جودة التحويل وسرعته بكلمات واضحة، على المعالج أو على بطاقة الرسومات (NVIDIA أو Intel أو AMD أو Apple).
- علامات تبيّن حقيقة كل تنسيق: مرفوع الدقة بالذكاء الاصطناعي، أو بمعدل بت محسّن، أو تالف، أو بعلامة مائية. ولا يُختار تنسيق مرفوع الدقة بالذكاء الاصطناعي ما دام غيره يفي بالغرض.
- تنبيه عندما يتيح تسجيل الدخول جودة أعلى أو الملف الأصلي.

</details>

<details>
<summary><strong>🔊 الصوت</strong></summary>

- **الصوت فقط** بتنسيق MP3 أو M4A أو Opus أو FLAC أو WAV، أو كما يوفّره الموقع؛ بجودة «الأفضل» أو «أصغر ملف» أو «بدون فقدان».
- مسارات Dolby والصوت المحيطي عندما تتوفر في الفيديو.
- **مستوى صوت ثابت** (نسخة الموقع ذات الصوت المتوازن) و**شدة صوت متساوية**.
- أغلفة مربّعة للموسيقى والبودكاست.

</details>

<details>
<summary><strong>📝 الترجمة والإضافات</strong></summary>

- ترجمة بتنسيق SRT أو WebVTT أو ASS، من إعداد أشخاص أو تلقائية، بأي لغة متوفرة في الفيديو، أو مسارات بعينها تحدّدها.
- داخل الفيديو، أو بجانبه، أو في مجلد للترجمة؛ ويقتصر **الترجمة فقط** على تنزيلها وحدها.
- مقاطع **SponsorBlock**: أبقِ مقاطع الرعاية والمقدمات وغيرها كما هي، أو ميّزها كفصول، أو احذفها من الفيديو.
- جزء من فيديو: اختر فصولًا على خط زمني أو اكتب الأوقات؛ ويكون القص عند أقرب إطار رئيسي، أو في الموضع المحدد بدقة.
- العلامات والفصول والغلاف داخل الملف نفسه؛ والصورة المصغّرة والوصف في ملفات منفصلة إن أردت.
- ملف قائمة تشغيل (<code dir="ltr">.m3u</code>) بجانب تنزيلات القائمة.

</details>

<details>
<summary><strong>📁 مكان حفظ الملفات</strong></summary>

- لكل نوع من التنزيلات مجلده، أو كلها في مجلد واحد.
- أسماء ملفات بالشكل الذي تريده، بحقول مثل العنوان والناشر والتاريخ والدقة وعنوان القائمة والترتيب فيها والبرنامج والموسم والحلقة، ومجلدات لكل قناة أو ألبوم أو برنامج.
- إذا كان الاسم مستخدمًا، يحصل الملف على اسم جديد؛ وإذا كان طويلًا، يُختصر ليناسب الحد المسموح.
- إذا كان المجلد على محرك أقراص غير متصل أو ممتلئ، تنتظر التنزيلات ولا تفشل.

</details>

<details>
<summary><strong>📋 قوائم التشغيل والقنوات والقوائم الأخرى</strong></summary>

- قوائم التشغيل، والقنوات (الفيديوهات وShorts والبثوث المباشرة السابقة والبودكاست وقوائم التشغيل)، والألبومات، وقوائم المزيج، والفيديوهات التي أعجبتك، والمشاهدة لاحقًا، ونتائج البحث، والبرامج، والخلاصات، والمعارض، والمنشورات.
- إذا احتوت القائمة على قوائم أخرى، كقوائم تشغيل قناة أو ألبومات فنان، يمر Arroxy عليها كلها.
- اختر كم عنصرًا تريد وأيها وبأي ترتيب؛ أو حدّدها بنفسك، واجعل لبعضها ملف تعريف مختلفًا.
- ما لديك بالفعل لا يُنزَّل مرة أخرى.
- تظهر القوائم الطويلة على أجزاء، مع **إدراج المزيد** و**إدراج الكل**؛ ويسألك Arroxy قبل بدء عدد كبير جدًا من التنزيلات.

</details>

<details>
<summary><strong>🎛 ملفات التعريف</strong></summary>

- ملفات تعريف مضمّنة للفيديو (أفضل جودة، ومن 4K إلى 480p، وAV1 لملفات أصغر)، ولأجهزة التلفزيون، وللمشاركة، و«الصوت فقط»، و«الترجمة فقط»، و«الصور»، و«المستندات»، و«كل شيء».
- أنشئ ملفات التعريف الخاصة بك، ورتّبها في مجموعات، واختر لها رموزًا، وانسخ أيًّا من المضمّنة أو أخفِه أو أعد ضبطه.
- تكمل **إعداداتك الافتراضية** ما لا يحدّده ملف التعريف؛ ويمكن ضبط أي خيار على **السؤال في كل مرة**.
- يوضّح كل خيار مصدر قيمته: «تلقائي»، أو إعداداتك الافتراضية، أو ملف التعريف، أو هذا التنزيل.
- غيّر خيارات أحد التنزيلات، ثم حدّث بها ملف التعريف أو احفظها في ملف تعريف جديد.
- عند تعديل ملف تعريف، تحتفظ التنزيلات الموجودة في قائمة الانتظار بالخيارات التي بدأت بها.

</details>

<details>
<summary><strong>⏯ التنزيلات والتحكم فيها</strong></summary>

- إيقاف مؤقت، واستئناف، وبدء فوري، وإعادة إلى قائمة الانتظار، وإعادة محاولة، وإلغاء؛ أو إيقاف كل التنزيلات مؤقتًا دفعة واحدة.
- حدّد عدة تنزيلات وطبّق عليها الإجراء نفسه؛ وابحث عن تنزيل، واعرض الكل، أو ما ينتظر إجراءً منك، أو ما هو قيد التنفيذ.
- أضف تنزيلًا دون بدئه.
- تفاصيل كل تنزيل: ملفاته، وخياراته (يمكنك تغييرها ما دام في الانتظار)، وخطواته.
- لكل انتظار سبب معروض: مكان شاغر للتنزيل، أو الاتصال، أو محرك أقراص ممتلئ أو غير متصل، أو موقع يطلب إبطاء الطلبات، أو تسجيل الدخول.
- إعادة المحاولة تلقائيًا، مع انتظار أطول في كل مرة.
- إعدادات **التنزيلات المتزامنة** و**عدد الروابط التي يتم فحصها في الوقت نفسه** و**عمليات التحويل المتزامنة**، و**حد السرعة** لكل التنزيلات معًا، و**تخفيف الضغط على المواقع** للمباعدة بين الطلبات المرسلة إلى الموقع الواحد.

</details>

<details>
<summary><strong>✅ المنتهية</strong></summary>

- ابحث في التنزيلات المنتهية، واعرض تنزيلات اليوم أو آخر 7 أيام أو آخر 30 يومًا.
- أظهر الملف في المجلد، أو افتحه، أو انسخ مساره أو رابطه، أو افتحه في الموقع، أو انقل ملفاته إلى سلة المحذوفات أو سلة المهملات.
- يمكن أن تختفي التنزيلات المنتهية من القائمة بعد 5 ثوانٍ؛ وتبقى ملفاتها.

</details>

<details>
<summary><strong>⌨ سطر الأوامر</strong></summary>

- كل التنزيلات والإعدادات وملفات التعريف وعمليات تسجيل الدخول، لا إضافة الروابط فقط.
- روابط من ملف أو من أمر آخر (pipe) باستخدام <code dir="ltr">--from</code>؛ و<code dir="ltr">--json</code> للنصوص البرمجية.
- أسئلة التطبيق وإجاباته نفسها، في الطرفية؛ ومساعدة تعمل حتى إن لم يكن Arroxy قيد التشغيل، وتوضّح كيفية تشغيله.

</details>

<details>
<summary><strong>🌐 المواقع</strong></summary>

- آلاف المواقع الواردة في قائمتَي [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) و[gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md)، مع معالجة خاصة لكل من YouTube وBandcamp وBluesky وDeviantArt وImgur وInstagram وMangaDex وPixiv وReddit وSoundCloud وTikTok وTumblr وVimeo وX.
- فيديو مضمّن في صفحة ويب: الصق رابط الصفحة لتحصل على الفيديو.
- تُزال أجزاء التتبّع من الروابط.
- عندما يرفض الموقع، يوضّح Arroxy السبب بكلمات بسيطة: حظر في بلدك، أو حماية من النسخ، أو تحقق من العمر، أو محتوى للأعضاء فقط، أو محتوى محذوف.

</details>

<details>
<summary><strong>⚙ الإعدادات والتحديثات</strong></summary>

- اتصال بالإعدادات نفسها التي يستخدمها هذا الكمبيوتر، أو مباشرةً، أو عبر خادم وكيل (HTTP أو HTTPS أو SOCKS5).
- واجهة بـ 16 لغة، تتبع لغة النظام ما لم تختر غيرها؛ وسمة فاتحة أو داكنة أو حسب النظام؛ ونصوص وعناصر تحكم بالحجم الذي يناسبك.
- بحث في الإعدادات، وطريقة لاستعادة إعدادات Arroxy الأصلية على هذا الجهاز.
- عرض الجديد بعد كل تحديث، بما في ذلك الإصدارات التي فاتتك؛ وتُحدَّث الأدوات دون انتظار إصدار جديد من Arroxy، بعد التحقق من توقيع Arroxy عليها.

</details>

#### 💻 ليس مجرد واجهة أخرى لأداة yt-dlp

معظم تطبيقات التنزيل نافذة تكتب أمر yt-dlp بدلًا منك. أما Arroxy فمختلف. أمر yt-dlp يعمل مرة واحدة ثم ينتهي، بينما يحتفظ Arroxy بكل التنزيلات في قائمة انتظار واحدة تبقى بعد إعادة التشغيل، ويتشاركها التطبيق والأمر <code dir="ltr">arroxy</code> ووكيل الذكاء الاصطناعي. وهو يباعد بين الطلبات كي يقلّ احتمال أن تحظرك المواقع، وإذا حظرتك انتظر ثم أعاد المحاولة من تلقاء نفسه. وعندما يعجز yt-dlp عن قراءة رابط، يسلّمه إلى gallery-dl، كما يعرف ما نزّلته من قبل. وإذا فشل شيء، أخبرك بالسبب وبطريقة الحل بدلًا من أن يتركك أمام سيل من النصوص. تحصل على آلاف المواقع نفسها، دون أن تتعلّم صفحة كاملة من خيارات الأوامر.

## <a id="install"></a>📥 التثبيت

| النظام | التنزيل |
| --- | --- |
| Windows | [![Windows](https://img.shields.io/badge/Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white) **المثبّت**](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows](https://img.shields.io/badge/Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white) **بدون تثبيت**](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![نسخة macOS لأجهزة Apple silicon](https://img.shields.io/badge/macOS-Apple%20silicon-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![نسخة macOS لأجهزة Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![نسخة Linux بتنسيق AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![نسخة Linux بتنسيق Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![نسخة Linux بتنسيق tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| المجاميع الاختبارية | [![SHA256](https://img.shields.io/badge/SHA256-4B5563?style=for-the-badge&logo=github&logoColor=white) **المجاميع الاختبارية**](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**كل ملفات أحدث إصدار ←**](https://github.com/Arroxy/arroxy/releases/latest)

إصدارات Windows وLinux مخصّصة لمعالجات Intel وAMD بمعمارية 64 بت (x64).

<ul dir="rtl">
<li>

**على Windows:** يتولى المثبّت (Setup) تثبيت Arroxy؛ أما النسخة بدون تثبيت (<code dir="ltr">Arroxy-win-x64-Portable.exe</code>) فتعمل مباشرةً، لكنها تحفظ إعداداتك وعمليات تسجيل الدخول وقائمة التنزيلات في المكان الذي يستخدمه المثبّت، لا بجانب الملف. وكلاهما غير موقّع، لذا قد يحذّرك Windows في المرة الأولى: راجع [التشغيل الأول على Windows](#windows-first-launch).

</li>
<li>

**على macOS:** نسخة Apple silicon لأجهزة Mac بشرائح M، ونسخة Intel لبقية الأجهزة. افتح الملف واسحب Arroxy إلى مجلد «التطبيقات».

</li>
<li>

**على Linux:** أمر واحد يثبّت AppImage مع إضافته إلى قائمة التطبيقات، ويتحقق منه بمقارنته بالمجاميع الاختبارية للإصدار:

<div dir="ltr">

```sh
curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
```

</div>

لتثبيت Flatpak بدلًا منه:

<div dir="ltr">

```sh
curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
```

</div>

ليس لديك <code dir="ltr">curl</code>؟ استخدم <code dir="ltr">wget -qO-</code> مكانه.

</li>
</ul>

تُحدَّث النسخة المثبّتة وتطبيق Mac وAppImage تلقائيًا؛ أما النسخة بدون تثبيت و<code dir="ltr">tar.gz</code> فتدلّانك على مكان تنزيل الإصدار الجديد، ويُحدَّث Flatpak بالأمر <code dir="ltr">flatpak update</code>.

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 التشغيل الأول على Windows</strong></summary>

عند فتح المثبّت أو النسخة بدون تثبيت لأول مرة، قد يعرض Windows الرسالة **«قام Windows بحماية جهاز الكمبيوتر»** (Windows protected your PC). إصدارات Arroxy لنظام Windows غير موقّعة، لذا لا يتعرّف SmartScreen على ناشرها؛ وهذا وحده لا يعني أن فيها أي مشكلة. للمتابعة:

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="نافذة «قام Windows بحماية جهاز الكمبيوتر»، مع تمييز الرابط «مزيد من المعلومات» (More info)">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="النافذة نفسها بعد النقر على «مزيد من المعلومات»، مع تمييز الزر «تشغيل على أي حال» (Run anyway)">
</p>

1. انقر على **مزيد من المعلومات** (More info).
2. انقر على **تشغيل على أي حال** (Run anyway).

وأحيانًا يشتبه Microsoft Defender أيضًا في التطبيقات غير الموقّعة. إذا أزال الملف، فاستعده من **أمن Windows › الحماية من الفيروسات والمخاطر › محفوظات الحماية**.

لا تنزّل Arroxy إلا من [صفحة الإصدارات](https://github.com/Arroxy/arroxy/releases/latest). إذا حصلت على الملف من أي مكان آخر، فاحذفه ونزّله من جديد من هناك.

| | المثبّت (Setup) | النسخة بدون تثبيت |
| --- | :---: | :---: |
| التثبيت | نعم | لا: تعمل من أي مكان |
| التحديث التلقائي | نعم | لا: تدلّك على مكان تنزيل الإصدار الجديد |
| في قائمة «ابدأ» | نعم | لا |
| إلغاء التثبيت | من إعدادات Windows | أوقف **فتح Arroxy عند تسجيل الدخول** في «الإعدادات»، ثم احذف الملف |
| الإعدادات وعمليات تسجيل الدخول وقائمة التنزيلات | <code dir="ltr">%LOCALAPPDATA%\Arroxy Core</code> | <code dir="ltr">%LOCALAPPDATA%\Arroxy Core</code> |
| سطر الأوامر <code dir="ltr">arroxy</code> | نعم | لا |

عند إزالة أي من النسختين، تبقى إعداداتك وعمليات تسجيل الدخول وقائمة التنزيلات في ذلك المجلد. لإزالتها أيضًا، اختر **إنهاء Arroxy** من قائمته في علبة النظام، ثم احذف <code dir="ltr">%LOCALAPPDATA%\Arroxy Core</code>.

للانتقال إلى كمبيوتر آخر، اختر **إنهاء Arroxy** من قائمته في علبة النظام، وانسخ ذلك المجلد إلى المكان نفسه على الكمبيوتر الجديد. تنتقل معه إعداداتك وعمليات تسجيل الدخول التي أجريتها في Arroxy. وتنتقل قائمة التنزيلات أيضًا، لكن Arroxy يميّز بين محركات الأقراص، ومحرك الكمبيوتر الجديد مختلف في نظره: لذا تظهر التنزيلات التي تمت على الكمبيوتر القديم وكأنها على محرك أقراص غير متصل، حتى إن نسخت ملفاتها.

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 التشغيل الأول على Linux</strong></summary>

يتولى أمر التثبيت أعلاه إعداد AppImage بالكامل. أما إذا نزّلت ملف AppImage وأردت تشغيله بنفسك، فاجعله قابلًا للتنفيذ أولًا:

<div dir="ltr">

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

</div>

إذا لم يُفتح بعد ذلك، فقد لا يتوفر FUSE في نظامك (الحزمة <code dir="ltr">fuse3</code>، وهي موجودة في معظم أنظمة سطح المكتب). شغّله دون تركيب (mount):

<div dir="ltr">

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

</div>

ملف <code dir="ltr">tar.gz</code> هو التطبيق نفسه دون غلاف AppImage ولا يحتاج إلى FUSE: فك ضغطه في أي مكان وشغّله.

<div dir="ltr">

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

</div>

إصدارات Linux بمعمارية x64 فقط، لذا لا تعمل على أجهزة ARM مثل Raspberry Pi.

</details>

<details>
<summary><strong><a id="check"></a>🔐 التحقق من الملف الذي نزّلته (SHA256)</strong></summary>

ينشر كل إصدار مجاميعه الاختبارية في [<code dir="ltr">SHA256SUMS</code>](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS)، لتتأكد من أن الملف وصل كاملًا ودون تغيير: شغّل الأمر الخاص بنظامك على الملف الذي نزّلته، ويجب أن يطابق المجموع الاختباري الظاهر سطر ذلك الملف في القائمة.

- على Windows: <code dir="ltr">certutil -hashfile Arroxy-win-x64-Setup.exe SHA256</code>
- على macOS: <code dir="ltr">shasum -a 256 Arroxy-mac-arm64.dmg</code>
- على Linux: <code dir="ltr">sha256sum Arroxy-linux-x64.AppImage</code>

وللحصول على رأي ثانٍ، ارفع الملف إلى [VirusTotal](https://www.virustotal.com).

</details>

## <a id="use"></a>🚀 الاستخدام

في التطبيق، الصق رابطًا في الخانة الموجودة في «التنزيلات» واضغط Enter. يعرض Arroxy التنزيل في قائمة الانتظار، ويسألك إن احتاج إلى قرار، ثم ينقله إلى «المنتهية» عند اكتماله.

<p>
<img src="ar/downloads-dark.webp" alt="«التنزيلات»: خانة لصق الروابط، وقائمة تشغيل في انتظار خياراتك، وقائمة تشغيل من 60 فيديو اكتمل منها 14، وتنزيلان آخران جاريان، واثنان بانتظار دورهما">
</p>

<p>
<img src="ar/done-dark.webp" alt="«المنتهية»: 14 فيديو مكتملًا من قائمة تشغيل في صف واحد، وأربعة تنزيلات أخرى منتهية، وقائمة أحد الصفوف مفتوحة عند «إظهار في المجلد»">
</p>

ويمكنك فعل الشيء نفسه من الطرفية: PowerShell أو موجه الأوامر على Windows، وأي صدفة (shell) على macOS وLinux.

| الأمر | ما يفعله |
| --- | --- |
| <code dir="ltr">arroxy add "&lt;link&gt;"</code> | تنزيل الرابط ومتابعته حتى النهاية |
| <code dir="ltr">arroxy plan --look-up "&lt;link&gt;"</code> | عرض ما يحتويه الرابط دون تنزيله |
| <code dir="ltr">arroxy task list</code> | عرض قائمة تنزيلاتك |
| <code dir="ltr">arroxy --help</code> | عرض كل ما عدا ذلك |

أبقِ علامتي الاقتباس: كثير من الروابط يحتوي على <code dir="ltr">&amp;</code>، ولهذا الرمز معنى خاص في الطرفية.

يضيف مثبّت Windows ونص التثبيت البرمجي على Linux وحزمة Homebrew (cask) الأمر <code dir="ltr">arroxy</code>، ويضيفه تطبيق Mac و<code dir="ltr">tar.gz</code> عند التشغيل لأول مرة. افتح بعدها نافذة طرفية جديدة، وعلى Linux سجّل الخروج ثم الدخول من جديد إن ظلّ الأمر غير موجود. أما النسخة بدون تثبيت وFlatpak وملف AppImage الذي نزّلته بنفسك فلا تضيفه.

## <a id="agent"></a>🤖 اطلب من وكيل الذكاء الاصطناعي

يستطيع وكيلك استخدام Arroxy على Windows وmacOS وLinux. لربطه، افتح **الوكلاء** في Arroxy:

<ul dir="rtl">
<li>

**Claude Desktop** (على Windows وmacOS) أو **VS Code** أو **LM Studio** أو **Grok Build** أو **Kiro**: انقر على الزر الخاص به، فيفتح التطبيق ويسألك قبل أن يضيف Arroxy.

</li>
<li>

**Claude Code** أو **Codex** أو وكيل برمجة آخر: انقر على **نسخ الطلب** والصقه في الوكيل، فيضيف Arroxy بنفسه. ثم أعد تشغيل الوكيل.

</li>
</ul>

<p>
<img src="ar/agents-dark.webp" alt="«الوكلاء»: زر لكل من Claude Desktop وGrok Build وVS Code وLM Studio وKiro، و«نسخ الطلب» لوكلاء البرمجة مثل Claude Code وCodex">
</p>

ثم اطلب ما تريد بكلماتك، مثلًا:

<ul dir="rtl">
<li>

«نزّل قائمة التشغيل هذه بصيغة MP3، أحدث 10 فقط: `<link>`»

</li>
<li>

«ما التنزيلات التي فشلت، ولماذا؟ أعد محاولة ما يمكن أن ينجح منها الآن.»

</li>
<li>

«أوقف كل التنزيلات مؤقتًا إلى أن أطلب منك استئنافها.»

</li>
</ul>

لا يلزم أن يكون Arroxy مفتوحًا: فأول طلب من وكيلك يشغّله دون نافذة (مع Flatpak، افتح Arroxy أولًا). ولا يمكن ربط النسخة بدون تثبيت على Windows: استخدم المثبّت بدلًا منها. والحذف خطوة مستقلة، كي يتمكن تطبيق وكيلك من طلب موافقتك قبل الحذف في كل مرة.

**للإضافة يدويًا** إلى أي تطبيق آخر يدعم MCP، ضع ما يلي ضمن خوادم MCP في إعداداته. وحيثما ورد <code dir="ltr">you</code>، اكتب اسم المستخدم لديك. وستجد في **الوكلاء** العنصر المطابق لنسختك تمامًا.

<details>
<summary><strong>Windows</strong></summary>

<div dir="ltr">

```json
{
  "mcpServers": {
    "arroxy": {
      "command": "C:\\Users\\you\\AppData\\Local\\Arroxy Core\\shell\\bin\\arroxy.exe",
      "args": ["mcp"]
    }
  }
}
```

</div>

لا يوجد عنصر للنسخة بدون تثبيت، لأنها تستخرج ملفاتها إلى مجلد جديد عند كل تشغيل: استخدم المثبّت بدلًا منها.

</details>

<details>
<summary><strong>macOS</strong></summary>

<div dir="ltr">

```json
{
  "mcpServers": {
    "arroxy": {
      "command": "/Applications/Arroxy.app/Contents/MacOS/Arroxy",
      "args": ["/Applications/Arroxy.app/Contents/Resources/app/dist/cli.js", "mcp"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

</div>

</details>

<details>
<summary><strong>Linux</strong></summary>

مع نص التثبيت البرمجي (إن نزّلت ملف AppImage بنفسك، فضع مساره مكان آخر مسار في المقطع أدناه):

<div dir="ltr">

```json
{
  "mcpServers": {
    "arroxy": {
      "command": "bash",
      "args": ["-c", "exec -a arroxy \"$0\" mcp", "/home/you/.local/share/arroxy/Arroxy.AppImage"]
    }
  }
}
```

</div>

مع Flatpak (افتح Arroxy قبل أن يستخدمه وكيلك):

<div dir="ltr">

```json
{
  "mcpServers": {
    "arroxy": {
      "command": "flatpak",
      "args": [
        "run",
        "--env=ELECTRON_RUN_AS_NODE=1",
        "--command=/app/main/arroxy-app",
        "io.github.antonio_orionus.Arroxy",
        "/app/main/resources/app/dist/cli.js",
        "mcp"
      ]
    }
  }
}
```

</div>

مع <code dir="ltr">tar.gz</code>، بعد تشغيله لأول مرة:

<div dir="ltr">

```json
{
  "mcpServers": {
    "arroxy": {
      "command": "/home/you/.local/bin/arroxy",
      "args": ["mcp"]
    }
  }
}
```

</div>

</details>

## <a id="coming"></a>🗺 ميزات قادمة

ما يُخطَّط لإضافته إلى Arroxy، بالترتيب المرجّح لوصوله. تجد القائمة نفسها في الشريط الجانبي للتطبيق، ضمن «ميزات قادمة».

### قريبًا

- **المكتبة**: كل ما تم تنزيله في مكان واحد

### مخطّط لها

- **الاشتراكات**: متابعة قناة أو قائمة تشغيل والحصول على الجديد
- **البث المباشر**: تسجيل بث مباشر
- **الوصول عن بُعد**: استخدام Arroxy من هاتفك أو من كمبيوتر آخر
- **الاستضافة الذاتية**: تشغيل Arroxy على جهاز NAS أو خادم منزلي
- **إضافة المتصفح**: إرسال الصفحة المفتوحة إلى Arroxy
- **البحث عبر الإنترنت**: العثور على فيديوهات وموسيقى في YouTube وYouTube Music وغيرهما
- **التنزيلات المجدولة**: بدء التنزيلات في الوقت الذي تختاره

### لاحقًا

لا مواعيد محددة بعد.

- **الاستوديو**: تعديل ما تم تنزيله
- **الأتمتة**: تنفيذ إجراء بعد التنزيل
- **المكوّنات الإضافية**: إضافة إمكانات جديدة إلى Arroxy
- **فصل الصوت البشري**: فصل الأغنية إلى غناء وموسيقى
- **التعرّف على الأغاني**: معرفة اسم الأغنية
- **ملخّصات الفيديو**: معرفة محتوى الفيديو قبل مشاهدته
- **خدمات الموسيقى**: الحصول من YouTube على أغاني قوائم تشغيلك في Spotify
- **سمات ألوان خاصة بك**: السمات الجاهزة أولًا، ثم سمات من تصميمك

## <a id="privacy"></a>🔒 الخصوصية

لا يتطلب Arroxy حسابًا، ويُبقي تنزيلاتك وملفات التعريف وعمليات تسجيل الدخول على جهازك. وهو يرسل تقارير استخدام مجهولة الهوية: حيث يشترط القانون الموافقة يسألك أولًا، وفي غير ذلك يُعلمك بها، ويمكنك إيقافها في أي وقت. ولا تُرسَل الملاحظات إلا عندما تضغط «إرسال»، ويعرض النموذج بالضبط ما سيُرسَل.

## <a id="help"></a>💬 المساعدة والملاحظات

هل واجهت مشكلة أو ينقصك شيء؟ استخدم **الملاحظات** في الشريط الجانبي للتطبيق، أو [افتح بلاغًا على GitHub](https://github.com/Arroxy/arroxy/issues)، أو اسأل على [Discord](https://discord.gg/ueGvXwQH8y). يُرجى ذكر النظام الذي تستخدمه وما فعلته.

التبرعات اختيارية؛ راجع [DONATE.md](../../DONATE.md).

## <a id="contributing"></a>🤝 المساهمة

يشرح [CONTRIBUTING.md](../../CONTRIBUTING.md) كيف بُني Arroxy والقواعد التي يتبعها كل تغيير. ويضم [GLOSSARY.md](../../GLOSSARY.md) مصطلحاته، ويوضّح [DESIGN.md](../../DESIGN.md) شكل شاشاته.

## <a id="terms"></a>📜 الشروط

ينزّل Arroxy ما تطلبه منه. وأنت المسؤول عمّا تنزّله، وعن الالتزام بشروط كل موقع وبقوانين المكان الذي تعيش فيه. يعتمد Arroxy على [yt-dlp](https://github.com/yt-dlp/yt-dlp) و[gallery-dl](https://github.com/mikf/gallery-dl) و[FFmpeg](https://ffmpeg.org).

## <a id="licence"></a>⚖ الترخيص

رخصة [GNU AGPL الإصدار 3 أو أي إصدار لاحق](../../LICENSE).

<sub>[Singularity © Blender Studio, CC BY-SA](https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0) · [Spring © Blender Foundation, CC BY](https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95) · [Cosmos Laundromat © Blender Foundation, CC BY](https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96)</sub>

## <a id="star-history"></a>⭐ تطوّر عدد النجوم

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="رسم بياني خطي لعدد نجوم Arroxy على GitHub، من يومه الأول حتى اليوم">
  </picture>
</a>

</div>
