<!-- Translated from README.md at 130f3fd38927a2113f59fbe2653fc7b0194ed1d8. -->

<div align="center">

<img src="../../build/banners/zh-Hans-f80f50dd3e.jpg" alt="Arroxy。粘贴链接，或直接浏览。前景的输入框中已粘贴链接，旁边有“下载”按钮和最高 8K 的画质选项。后方的“探索”页面打开了一个频道" width="1200">

# Arroxy

免费开源的下载器，支持 YouTube 和其他数千个网站，自带浏览器和命令行。适用于 Windows、macOS 和 Linux。

没有广告，无需注册，没有付费版，也没有使用限制。

**粘贴链接，或者交给你的 AI 智能体**：支持 Claude、Codex、VS Code、LM Studio 等。[一分钟完成连接 →](#agent)

[**↓ 安装 Arroxy**](#install) &nbsp;·&nbsp; [**网站**](https://arroxy.com)

<p>
<a href="#agent"><img src="zh-Hans/way-ask-dark.webp" alt="支持 AI 智能体：Claude、Codex、VS Code 和 LM Studio。一条下载三部影片的请求，以及 Arroxy 下载完成后智能体的答复" width="462"></a>
<a href="#use"><img src="zh-Hans/way-paste-dark.webp" alt="粘贴链接：Arroxy 中显示一个视频的链接，以及从 1080p 到 8K 的分辨率选项，每项都标有文件大小" width="368"></a>
</p>

<p>
  <img src="https://img.shields.io/badge/支持%20AI%20智能体-30363d?style=flat" alt="支持 AI 智能体" height="22">
  <img src="https://img.shields.io/badge/内置浏览器-30363d?style=flat" alt="内置浏览器" height="22">
  <img src="https://img.shields.io/badge/登录你的账号-30363d?style=flat" alt="登录你的账号" height="22">
  <img src="https://img.shields.io/badge/最高%208K-30363d?style=flat" alt="最高 8K" height="22">
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <img src="https://img.shields.io/badge/杜比音频-30363d?style=flat" alt="杜比音频" height="22">
  <img src="https://img.shields.io/badge/截取视频片段-30363d?style=flat" alt="截取视频片段" height="22">
  <img src="https://img.shields.io/badge/播放列表和频道-30363d?style=flat" alt="播放列表和频道" height="22">
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <img src="https://img.shields.io/badge/字幕-30363d?style=flat" alt="字幕" height="22">
  <img src="https://img.shields.io/badge/媒体库和播放器-30363d?style=flat" alt="媒体库和播放器" height="22">
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <img src="https://img.shields.io/badge/命令行-30363d?style=flat" alt="命令行" height="22">
  <img src="https://img.shields.io/badge/数千个网站-30363d?style=flat" alt="数千个网站" height="22">
</p>

**阅读语言：** [Deutsch](README.de.md) · [English](../../README.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Nederlands](README.nl.md) · [Polski](README.pl.md) · [Português (Brasil)](README.pt.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [Русский](README.ru.md) · [Українська](README.uk.md) · **简体中文** · [繁體中文](README.zh-Hant.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

[Windows 首次启动](#windows-first-launch) · [Linux 首次启动](#linux-first-launch) · [校验下载的文件](#check)

[![发布版本](https://img.shields.io/github/v/release/Arroxy/arroxy?label=发布版本&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![许可证](https://img.shields.io/badge/许可证-AGPL--3.0--or--later-blue)](../../LICENSE) ![语言](https://img.shields.io/badge/语言-16-blue)

[![加入 Discord 社区](https://img.shields.io/badge/加入%20Discord%20社区-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/ueGvXwQH8y)
[![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/arroxy_app)

如果 Arroxy 帮你省了时间，点个 ⭐ 能让更多人发现它。

</div>

视频、音乐等各种内容，只要来自 [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) 和 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) 列出的网站，都能下载；链接直接指向的任何文件也能下载。粘贴链接就能拿到合适的文件，也可以直接在应用里浏览，看到哪一页就下载哪一页。

## 目录

- [✨ 能做什么](#features)
- [🧰 全部功能](#everything)
- [📥 安装](#install)
- [🚀 使用方法](#use)
- [🤖 交给你的 AI 智能体](#agent)
- [🔒 隐私](#privacy)
- [💬 帮助和反馈](#help)
- [🤝 参与贡献](#contributing)
- [📜 使用条款](#terms)
- [⚖ 许可证](#licence)
- [⭐ Star 历史](#star-history)

## <a id="features"></a>✨ 能做什么

**粘贴链接，拿到文件**。Arroxy 会替你选好合适的选项，日常下载什么都不用设置。想自己选时，每个选项都是点一下就能改。

<p>
<img src="zh-Hans/paste-dark.webp" alt="输入框中已粘贴一个链接，旁边有“下载”按钮、预设和最高 8K 的画质选项；下方是正在进行和已完成的下载">
</p>

<table>
<tr>
<td width="50%">
<h3>播放列表和频道</h3>
<p>整个播放列表或频道都能下载，也可以只选想要的视频，还能给其中一些换用其他预设。</p>
<p><a href="#g-lists">播放列表</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableList-dark.webp" alt="一个播放列表，部分视频使用不同的预设：第一节课用“4K 视频”，两节用“仅音频”，其余用“1080p 视频”">
</td>
</tr>
<tr>
<td width="50%">
<h3>各种可用画质，最高 8K</h3>
<p>视频提供的每种分辨率，无论 SDR 还是 HDR，都会列出来，并标明文件大小。可以让预设替你选，也可以自己选。</p>
<p><a href="#g-quality">质量</a> · <a href="#g-sound">音频</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableQuality-dark.webp" alt="一个下载正在询问质量：按分辨率和编码列出网站提供的所有大小，分为 SDR 和 HDR，并标出预设选中的那一个">
</td>
</tr>
<tr>
<td width="50%">
<h3>音频和字幕，随你选</h3>
<p>可以选择音轨的语言，选杜比或普通音频，也可以只把音频存为 MP3。视频提供哪些语言的字幕，就能下载哪些。</p>
<p><a href="#g-sound">音频</a> · <a href="#g-extras">字幕</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableSound-dark.webp" alt="一个下载正在询问要哪些音频和字幕：音频有七种语言，英语是原声，每条音轨都标明比特率和大小；人工制作的字幕有十二种语言">
</td>
</tr>
<tr>
<td width="50%">
<h3>在应用里直接浏览</h3>
<p>“探索”是内置浏览器。打开网页，点一下就能下载页面上的视频等内容。下载列表显示在网页旁边。</p>
<p><a href="#g-explore">探索</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableExplore-dark.webp" alt="“探索”中打开的频道视频页面，地址旁边是“下载”按钮，页面旁边的面板里是“下载”列表">
</td>
</tr>
<tr>
<td width="50%">
<h3>你的内容，都在媒体库里</h3>
<p>下载过的一切集中在一处，你原有的视频和音乐文件夹也在旁边。用筛选条件找到它，直接在 Arroxy 中播放，从上次停下的地方接着看。</p>
<p><a href="#g-library">媒体库</a> · <a href="#g-player">播放器</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableShelf-dark.webp" alt="媒体库：一张专辑、几部电影、家庭视频和一门课程以图片显示，上方是可以继续播放的一门课程和一个视频，旁边一栏是筛选条件">
</td>
</tr>
<tr>
<td width="50%">
<h3>课程和笔记</h3>
<p>装着带编号课程视频的文件夹会显示为一门课程，包含各个单元、配套的 PDF，以及你看过哪些课。看视频时随时可以写笔记，笔记会保存在你自己文件夹中的 Markdown 文件里。</p>
<p><a href="#g-courses">课程和笔记</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableCourse-dark.webp" alt="媒体库中的一门绘画课程：课程分为三个单元，八节课已看完四节，附有一份 PDF 材料清单，还有“继续播放”按钮">
</td>
</tr>
<tr>
<td width="50%">
<h3>只下载视频片段</h3>
<p>在时间轴上选择章节，或输入开始和结束时间。</p>
<p><a href="#g-extras">视频片段和字幕</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tablePart-dark.webp" alt="一个绘画课程视频，正在询问要下载哪一部分：章节显示在时间轴和列表中，也可以输入开始和结束时间">
</td>
</tr>
<tr>
<td width="50%">
<h3>预设</h3>
<p>把常用的下载选项存为预设，包括下载视频还是仅下载音频，以及质量、格式和保存文件夹。之后可以为每项下载选择预设，也可以让 Arroxy 根据链接自动选择。</p>
<p><a href="#g-profiles">预设</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableProfiles-dark.webp" alt="“预设”中的“1080p 视频”预设：下载内容、最高质量、字幕和文件夹固定在顶部，其他所有选项都在下方的各个分区里">
</td>
</tr>
<tr>
<td width="50%">
<h3>为媒体服务器整理好文件</h3>
<p>选择媒体库类型，例如“音乐”或“电视节目”，每个下载都会以合适的名称存入合适的文件夹。</p>
<p><a href="#g-files">文件存放位置</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableLibrary-dark.webp" alt="媒体库类型设为“音乐”后，“仅音频”预设的保存位置：专辑文件夹位于艺术家文件夹下，文件名以曲目编号开头">
</td>
</tr>
<tr>
<td width="50%">
<h3>下载好的文件还能再处理</h3>
<p>在<strong>下载</strong>或<strong>媒体库</strong>中，打开已下载视频的<strong>…</strong>菜单，即可截取片段、提取音频或转换视频。</p>
<p><a href="#g-finished">已完成的下载</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/fileConvert-dark.webp" alt="对已完成的视频使用“转换”：视频编码选了 H.265，并注明副本会保存在原文件旁边，原文件保持不变">
</td>
</tr>
<tr>
<td width="50%">
<h3>在任何应用中下载</h3>
<p>复制链接，按 Ctrl+Shift+D（Mac 上是 ⇧⌘D），Arroxy 不用打开窗口就会开始下载。</p>
<p><a href="#g-daily">日常使用</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/tableHotkey-dark.webp" alt="下载快捷键：Windows 和 Linux 上是 Ctrl+Shift+D，macOS 上是 Shift+Cmd+D。下方的“下载”列表显示了通过快捷键启动的任务">
</td>
</tr>
<tr>
<td width="50%">
<h3>交给你的 AI 智能体</h3>
<p>像平时说话一样，告诉 Claude、Codex 或其他智能体你想下载什么。它会用 Arroxy 下载，并一直跟进到文件保存好。</p>
<p><a href="#agent">一分钟完成连接</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/agents-dark.webp" alt="“智能体”页面：Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio 和 Kiro 各有一个按钮，另有“复制提示词”，供 Claude Code、Codex 等编程智能体使用">
</td>
</tr>
<tr>
<td width="50%">
<h3>外观由你定</h3>
<p>八个主题中有呈现北极光的 Aurora。白天和夜晚可以各选一个，所有主题都能开启玻璃效果，强调色和字体也可以自己选。</p>
<p><a href="#g-settings">设置</a> →</p>
</td>
<td width="50%">
<img src="zh-Hans/themes.webp" alt="七个主题下的“下载”界面：Aurora 的深色和浅色模式，以及另外六个主题，每个都是一半深色、一半浅色">
</td>
</tr>
</table>

还有：

- **登录一次**，就能下载你的账号能看到的内容，例如私享视频。登录状态可以取自你在用的浏览器、Cookie 文件或“探索”。下载量大的账号可能会被网站限制或封禁。
- **什么文件都能保存**。粘贴直接指向镜像文件、应用、压缩包或文档的链接，Arroxy 就会原样保存，并保留原来的文件名。如果链接中途失效，已下载的部分会保留：给它同一文件的新链接，就会从中断处继续；如果网站不支持续传，则会重新开始。
- **找到视频里说过的话**。**转写文稿**可以搜索你的视频中说的内容，文字就显示在视频旁边，方便对照阅读。
- **一切由你掌控**。下载可以暂停、继续和重试。需要你做决定时，它会先询问，再等你回答。
- **在命令行中使用**，也可以写进脚本，或在 AI 智能体的终端里运行，下载和选项都与应用中的一样。

## <a id="everything"></a>🧰 全部功能

<details open>
<summary><strong><a id="g-daily"></a>⚡ 日常使用</strong></summary>

- **在任何应用中下载**。复制链接，按 Ctrl+Shift+D（Mac 上是 ⇧⌘D），Arroxy 不用打开窗口就会开始下载。按键可以更改；如果桌面环境不允许这样的快捷键，把链接粘贴到 Arroxy 即可。

  <p>
  <img src="zh-Hans/hotkey-dark.webp" alt="下载快捷键，在 Windows 和 Linux 上是 Ctrl+Shift+D，在 macOS 上是 Shift+Cmd+D；旁边是用它在“下载”中开始的下载">
  </p>

- **复制的链接会等着你**。在其他应用中复制的链接会自动填入新下载的输入框，随时可以查询，也可以撤销。
- **随处粘贴**：在窗口中的任何位置按 Ctrl+V（Mac 上是 ⌘V）。也可以把任意文本粘贴到**多个链接**，或把 `.txt`、`.csv`、`.html` 或书签文件拖进去：链接会按网站分组，不想要的取消勾选即可。
- **关闭窗口后继续运行**，在支持的桌面环境中会留在通知区域（Mac 上是菜单栏），还可以在你登录电脑时自动打开。
- **退出或更新都不会丢失下载**：下载会先暂停，下次启动时继续。
- **通知**会在下载需要你处理时提醒你。

</details>

<details open>
<summary><strong><a id="g-quality"></a>🎞 质量和格式</strong></summary>

- 最高 8K，采用最高帧率；喜欢 HDR 的话也可以优先选择。
- **选择质量**：按分辨率和编码列出视频提供的所有大小，分为 SDR 和 HDR，并标出预设选中的那一个；点击**为什么选这个？**，就能看到决定因素。

  <p>
  <img src="zh-Hans/quality-dark.webp" alt="一个下载正在询问质量：按分辨率和编码列出网站提供的所有大小，分为 SDR 和 HDR，并标出预设选中的那一个">
  </p>

- MP4、MKV 或 WebM，只要网站提供相应编码，就无需转换。
- **想要的编码，网站没有也能得到**：选择 AV1、VP9、H.264 或 H.265，再开启**网站没有所需格式时进行转换**，Arroxy 就会在下载后转换为 H.264、H.265 或 AV1，并尽可能使用显卡。“适用于电视”和“用于分享”的预设已经默认这样做。

  **只针对一个视频**，用“先选择”：选好编码并勾选“转换”，凡是网站没有提供该编码的大小，都会标明由哪种编码转换而来。

  <p>
  <img src="zh-Hans/convert-dark.webp" alt="单个视频的选项：编码选了 H.265，已勾选“网站不提供时转换为 H.265”；每种大小都是 H.265 文件，卡片上标着“由 AV1 转换”或“由 VP9 转换”">
  </p>

  <details>
  <summary><strong>在预设或“设置”中一次设好</strong></summary>

  **在预设中**：对使用该预设的所有下载生效。

  <p>
  <img src="zh-Hans/codec-dark.webp" alt="“1080p 视频”预设的画面选项：视频编码选了 H.265，已开启“网站没有所需格式时进行转换”，下方是转换质量和转换速度">
  </p>

  **在设置 › 视频和音频中**：对所有下载生效，除非预设另有设定。

  <p>
  <img src="zh-Hans/encoding-dark.webp" alt="“设置”的“视频和音频”页面中，适用于所有下载的画面选项：视频编码选了 H.265，已开启“网站没有所需格式时进行转换”，下方是转换质量和转换速度">
  </p>

  </details>
- **最高帧率由你定**：网站只有更高的帧率时，Arroxy 可以把它降到你设定的帧率，新下载和已完成的下载都可以。
- 转换质量和转换速度都用通俗的话说明，可以使用处理器或显卡（NVIDIA、Intel、AMD、Apple）。
- 如实标明格式的情况：AI 放大、增强比特率、已损坏或带水印。只要有其他格式可用，就会跳过 AI 放大的格式。
- 如果登录后能得到更好的质量或原始文件，会提示你。

</details>

<details>
<summary><strong><a id="g-sound"></a>🔊 音频</strong></summary>

- **仅音频**可以存为 MP3、M4A、Opus、FLAC 或 WAV，也可以保留网站提供的格式；质量可选最佳、最小文件或无损。
- 视频提供杜比音轨或环绕声音轨时，也可以下载。

  <p>
  <img src="zh-Hans/sound-dark.webp" alt="一个下载正在询问要哪些音频和字幕：音频有七种语言，英语是原声，每条音轨都标明比特率和大小；人工制作的字幕有十二种语言">
  </p>

  <p>
  <img src="zh-Hans/dolby-dark.webp" alt="一场音乐会，正在询问要哪种音频：Opus、AAC、Dolby Digital Plus 和 Dolby Digital 音轨">
  </p>

- **一个文件包含多种语言的音频**，每种语言各为一条音轨；默认选择你的语言，没有时选择原声。除非你要求，否则会跳过 AI 配音和音频描述的音轨。
- **稳定音量**（网站提供的音量均衡版本）和**统一响度**。
- 音乐和播客使用方形封面。
- **适合播放器的歌曲标签**：同一张专辑的歌曲会归在一起；如果网站提供，日期会显示为歌曲的发行日；来自艺术家自己频道的音乐视频，标题可以只保留歌名。

</details>

<details>
<summary><strong><a id="g-extras"></a>📝 字幕和附加内容</strong></summary>

- 字幕可存为 SRT、WebVTT、ASS 或 LRC，人工制作和自动生成的都行；视频有的语言都能选，也可以直接勾选具体的字幕轨道。
- **字幕的保存方式**：嵌入视频、另存为单独文件（放在视频旁边或字幕文件夹中），或两者都要；选择**仅在“转写文稿”中**，就只保留字幕的文字，可以在**转写文稿**标签页中阅读，也可以在**转写文稿**页面中搜索。**仅字幕**则只下载字幕。
- **获取字幕**：为你已有的视频获取字幕。选好语言，Arroxy 就会把字幕文件放在视频旁边、嵌入视频，或只保留文字供你阅读，无需重新下载视频。
- **播放时显示字幕**：开启后，大多数播放器会自动显示视频中内嵌的第一种语言的字幕。
- **SponsorBlock**：赞助片段、片头等部分可以保留、标记为章节，或直接剪掉。
- 只下载视频的一部分：在时间轴上选择章节，或输入时间；可以在最近的关键帧处剪切，也可以精确剪切。

  <p>
  <img src="zh-Hans/part-dark.webp" alt="一个绘画课程视频，正在询问要下载哪一部分：章节显示在时间轴和列表中，也可以输入开始和结束时间">
  </p>

- 标签、章节和封面会写入文件；缩略图和简介也可以另存为文件。
- **歌词**：开启后，会为下载的歌曲获取歌词。歌曲所在的网站有歌词就用网站的，没有就到 [lrclib.net](https://lrclib.net) 查找；歌词会写入歌曲的标签，并在歌曲旁边存为 `.lrc` 文件。用**从 lrclib.net 获取歌词**可以为你已有的歌曲添加歌词。
- 列表的下载旁边可以附带播放列表文件（`.m3u`）。
- **用文字看视频里说了什么**：已完成的视频或音频下载都有**转写文稿**标签页。点击**获取转写文稿**，Arroxy 就会保存网站字幕的文字和时间，无需重新下载视频。你可以在其中查找词语、复制文字，或将其另存为文本或字幕；你的 AI 智能体也能读取。
- **转写文稿**也有单独的页面，可以搜索你的下载和你自己文件夹的字幕中说的所有内容，也能搜索名称和简介。在那里打开一个视频，就能在旁边阅读它的文字：点击某一行，就能从那里开始播放、复制这一行，或把它保存到你的笔记。**导出**可以复制或保存全文。
- **按章节拆分下载**，每章各存为一个带编号的文件，还可以同时保留完整文件。

</details>

<details open>
<summary><strong><a id="g-lists"></a>📋 播放列表、频道和列表</strong></summary>

- 播放列表、频道（视频、Shorts、过往直播、播客、播放列表）、专辑、合辑、赞过的视频、稍后观看、搜索结果、节目、信息流、图库和帖子。
- 从 YouTube Music 上的播客页面，或频道的“播客”标签页下载时，每个节目都有自己的文件夹。
- 列表中还有列表时，例如频道的播放列表或艺术家的专辑，会逐个展开。
- **属于列表的视频**会先询问：只下载这个视频，还是下载整个列表。
- 选择下载多少、下载哪些、按什么顺序；也可以自己勾选，并给其中一些换用其他预设。

  <p>
  <img src="zh-Hans/list-dark.webp" alt="一个播放列表，正在询问要下载其中哪些视频：已勾选五节课，全部使用同一个预设，按钮显示“下载 5 个视频”">
  </p>

  <p>
  <img src="zh-Hans/perItem-dark.webp" alt="同一个播放列表，部分视频使用不同的预设：第一节课用“4K 视频”，两节用“仅音频”，其余用“1080p 视频”">
  </p>

- **列表筛选**：只保留特定日期范围、时长或语言的内容，排除直播或只要直播，也可以只下载最前面几个你还没有的。

  <p>
  <img src="zh-Hans/filters-dark.webp" alt="播放列表的提问，展开了列表选项：时长、日期、观看次数、频道标签页和保留的部分">
  </p>
- **下载**旁边有一行文字，说明每个视频会以什么质量和格式保存，例如“最高 1080p，MP4”。
- **用你的语言显示 YouTube 标题**：从播放列表、频道或搜索结果中选择时，你会看到上传者用你的 Arroxy 界面语言写的标题，也可以在“设置”中改选其他语言。文件仍保留原标题。
- 你已经有的不会重复下载。你添加到媒体库的文件夹中的文件也算在内，只要文件的标签里有该视频的链接。
- 长列表会分批列出，可以点**列出更多**和**全部列出**；要开始的下载数量特别多时，Arroxy 会先询问你。

</details>

<details>
<summary><strong><a id="g-explore"></a>🧭 探索</strong></summary>

- 在 Arroxy 中浏览 YouTube 或任何网站，用你的预设下载当前的视频、列表或频道；点**下载**旁边的箭头可以换用其他预设。

  <p>
  <img src="zh-Hans/explore-dark.webp" alt="“探索”中打开的频道视频页面，地址旁边是“下载”按钮，页面旁边的面板里是“下载”列表">
  </p>

- 右键点击页面上的链接即可下载。
- 你的下载显示在网页旁边的面板里，可以放在右侧或左侧，也可以叠放在网页之上。
- 地址栏可以打开网址，也可以用你选择的搜索引擎搜索。
- 直接在工具栏里缩放网页，从 25% 到 500%。
- 按网站查看和删除“探索”的 Cookie。
- 点一下即可在网页上**拦截广告**（默认关闭）。
- 网页自身发起的下载也由 Arroxy 接管，存入你的文件夹；“探索”同样遵循 Arroxy 的连接设置。
- 起始页会显示你最常下载的网站。

</details>

<details open>
<summary><strong>🌐 网站</strong></summary>

- 支持 [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) 和 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) 列出的数千个网站，并对 YouTube、Bandcamp、Bluesky、DeviantArt、Facebook、Imgur、Instagram、Pixiv、Reddit、SoundCloud、TikTok、Tumblr、Vimeo 和 X 做了专门处理。
- **图片和帖子**，不再只有视频和音频：除了 yt-dlp，现在还有 gallery-dl，图片网站、图库和社交帖子也能下载。一个下载器读取不了链接时，会换另一个来试。
- **按网站设置登录**：每个网站的登录来自哪里（浏览器配置文件、Cookie 文件或“探索”），以及何时使用：仅在要求时、也用于获取更好的文件，或用于每次下载。

  <p>
  <img src="zh-Hans/sites-dark.webp" alt="“网站”中设置了三个网站：YouTube 的登录来自“探索”，也用于获取更好的文件；Instagram 使用“图片”预设；TikTok 使用“用于分享”预设">
  </p>
- **Facebook 帖子中的图片**：可以全部下载，也可以用某张照片的链接只下载那一张。目前还不支持下载整个相册和个人主页。
- 网页中嵌入的视频：粘贴网页链接，就能下载视频。
- 自动去掉链接中的跟踪参数。
- 网站拒绝下载时，Arroxy 会用通俗的话说明原因：国家或地区限制、版权保护、年龄验证、仅限会员，或内容已删除。

</details>

<details>
<summary><strong><a id="g-profiles"></a>🎛 预设</strong></summary>

- 内置预设涵盖视频（最佳质量、4K 到 480p、文件更小的 AV1）、适用于电视、用于分享、仅音频、仅字幕、转写文稿、图片、文档和全部内容。

  <p>
  <img src="zh-Hans/profiles-dark.webp" alt="添加栏的预设选择面板：预设分列显示，有用于视频的、适用于电视的，还有仅音频、仅字幕或仅图片的">
  </p>

- **每个链接都用合适的预设**：音乐和播客存为音频，图片存为图片；网站用你为它指定的预设，其他链接都用你平常的预设。**设置 › 链接的预设**会列出哪些链接用哪个预设，你可以更改；如果你用过 1.3 之前的 Arroxy，请在那里开启这项功能。
- 可以创建自己的预设，给预设分组、设置图标；内置预设可以复制、隐藏或重置。

  <p>
  <img src="zh-Hans/editor-dark.webp" alt="“预设”中的“1080p 视频”预设：下载内容、最高质量、字幕和文件夹固定在顶部，其他所有选项都在下方的各个分区里">
  </p>

- 用预设下方的**仅限本次**，可以只为这次添加的内容更改选项，预设本身保持不变。
- 预设中没有设置的选项由**你的默认设置**补上；任何选项都可以设为**每次询问**。
- 你常改的几个选项排在最前面，你也可以自己挑一些置顶。其余的搜一下就能找到，打错字也没关系。
- 每个选项都会显示来源：自动、你的默认设置、预设，或此下载。
- 更改某个下载的选项后，可以更新它的预设，也可以另存为新预设。
- 编辑预设时，队列中的下载仍会保留原来的选项。

</details>

<details open>
<summary><strong><a id="g-files"></a>📁 文件存放位置</strong></summary>

- **为媒体服务器整理好文件**：选择媒体库类型（音乐、播客、电视节目、电影、课程、频道等），每个下载都会存入各自的文件夹，并取好相应的名称，例如 `Artist/Album/03 Title`，还可以附带 `.nfo` 信息文件和封面。媒体库类型只决定文件在驱动器上的存放位置；无论是什么类型，你的文件都会显示在**媒体库**页面中。

  <p>
  <img src="zh-Hans/library-dark.webp" alt="媒体库类型设为“音乐”后，“仅音频”预设的文件存放位置：专辑文件夹位于艺术家文件夹下，文件名由曲目编号和曲名组成，示例为 An artist/An album/03 A track">
  </p>
- 每类下载各有自己的文件夹，也可以全部放进一个文件夹。
- 文件名由你定，可用的字段有标题、上传者、日期、分辨率、列表标题、列表中的位置、节目、季和集等，还可以按频道、专辑或节目建立文件夹；或在**先选择**中自己给单个文件取名。
- 名称已被占用时会换个新名称，太长时会自动缩短。
- 文件夹所在的驱动器未连接或已满时，下载会等待，不会失败。

</details>

<details>
<summary><strong>⏯ 下载和控制</strong></summary>

- 暂停、继续、立即开始、回到原排队位置、重试和取消，也可以一次暂停所有下载。
- **一次处理数千个链接或下载**：粘贴、勾选、暂停、继续和移除都很快；窗口会先显示最前面的下载，其余的继续加载。
- **一个列表看全部**：正在进行的下载、需要你处理的下载，以及按完成日期分组的下载，都在**下载**里。
- 可以搜索下载项，显示全部，也可以只看需要你处理、进行中、已完成或已取消的；还能按网站、类型或结束时间筛选。
- 以卡片显示，窗口够宽时也可以用表格：选择要显示的列，移动列、调整列宽，并按名称、状态、进度、大小、质量、频道、网站、文件夹或日期排序。
- 第三种视图**排队中**：显示每个网站接下来轮到哪个下载，以及它为什么在等。网站拒绝 Arroxy 的请求时，会由一个下载代表所有下载再次尝试。
- 选中多个下载一起操作，例如为尚未开始的下载更改文件夹。
- 右键点击某个下载可以打开它的菜单；选中多个下载后右键点击，可以看到能对它们一起进行的操作。
- 添加但不开始。
- 在你选定的时间（例如夜间）开始下载，并让电脑在下载完成后进入睡眠模式。
- **所有下载共用一个速度限制**：单个下载可以用满限速所允许的带宽。调整限速后，新上限会在几秒内对正在进行的下载生效，无需重新开始。某些流媒体，以及你自己的 yt-dlp 或 gallery-dl，可能不会遵守此限制。
- 为单个下载项或整个播放列表单独设置速度限制。
- 每个下载的详情：文件、选项（等待时可以更改）和步骤。
- 只要网站提供，下载开始前就能在表格中看到准确的大小。
- 显示每个下载的剩余时间，以及全部下载的总剩余时间。
- 每次等待都会说明原因：等待下载名额、网络连接、驱动器已满或未连接、网站要求放慢速度，或需要登录。
- **下载会自己等待，再自动继续**：等网络恢复，或等尚未发布的视频上线。
- **网站打不开？** 如果网站没有响应，而你的电脑上正在运行代理应用，Arroxy 会在该下载中建议使用这个代理。点击一下，就会通过它尝试连接网站，只有网站响应了，Arroxy 才会切换。
- 自动重试，每次等待的时间逐渐延长；如果某个下载持续一天都以同样的方式失败，就会停止；如果该网站的其他下载能成功，会更早停止。尝试多久由你选择。
- 因同一原因卡住的下载合并为一行，用一个按钮就能全部处理；失败的下载点一下就能重试。
- 点击失败下载上的**报告问题**，会打开反馈表单，里面已注明是哪个下载；无需账号。
- 可以设置**同时下载数**、**同时查询的链接数**和**同时转换数**；在**网站限制**中，还可以为每个网站设置同时下载多少个、链接之间的间隔，以及每小时多少个链接。

</details>

<details>
<summary><strong><a id="g-finished"></a>✅ 已完成的下载</strong></summary>

- 完成后仍留在**下载**中，按结束日期分组，文件也会显示在[媒体库](#g-library)中。
- 查看今天、最近 7 天或最近 30 天的下载，并按最新、最早、最大或名称排序。
- 在文件夹中显示、打开、复制路径或链接、在网站上打开、重新下载，或把文件移到回收站或废纸篓。
- **下载好的文件还能再处理**。在**下载**或**媒体库**中，已完成的视频或歌曲的 **…** 菜单里有**截取**、**提取音频**和**转换**（把视频转换为 H.264、H.265 或 AV1），它们会在文件所在的文件夹中生成副本。在**下载**中，还可以统一响度、更改封装格式（例如从 MKV 改为 MP4），或剪掉 YouTube 视频里的赞助片段；这些操作会改动文件本身，旧文件会移到回收站或废纸篓。

  在终端中，`arroxy result list` 会列出你的文件，下面这条命令会从其中一个文件截取一分钟，另存为副本：`arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`

  <p>
  <img src="zh-Hans/fileMenu-dark.webp" alt="已完成视频的菜单：“截取”、“提取音频”和“转换”，“更改此文件”下面还有“响度”、“更改封装格式”、“嵌入”和“SponsorBlock”">
  </p>

  <p>
  <img src="zh-Hans/fileConvert-dark.webp" alt="对已完成的视频使用“转换”：视频编码选了 H.265，并注明副本会保存在原文件旁边，原文件保持不变">
  </p>

- 下载完成后，可以在 5 秒后自动从列表中移除，文件仍会保留在驱动器上和媒体库中。

</details>

<details open>
<summary><strong><a id="g-library"></a>📚 媒体库</strong></summary>

- **下载过的一切，都在一处**，即使它们早已离开**下载**：视频、歌曲和文档逐个显示，播放列表、专辑和频道则各自合为一项，并列出其中有什么、还缺什么。点一下按钮，就能补齐其余部分。
- 可以以图片或表格显示，并按类型、网站、时间、你的文件夹，以及有没有转写文稿来筛选。搜索可以查找标题、艺术家或文件。
- **你已有的文件夹**：在筛选条件的**你的文件夹**下添加一个视频或音乐文件夹，其中的文件就会和你的下载一起显示。Arroxy 绝不会更改其中的任何内容。文件有变动时，点击**同步**即可。
- **每项内容的详情**：播放器、文件、来自哪个下载和频道、属于哪些播放列表，以及由它生成了什么。
- **移出媒体库**会隐藏一项内容，直到你将它移回，它的文件则始终保留。**移到回收站**会先说明哪些会移走、哪些会保留；你自己文件夹中的文件始终会保留。

</details>

<details open>
<summary><strong><a id="g-player"></a>▶ 播放器</strong></summary>

- **在 Arroxy 中播放视频和音乐**，从上次停下的地方继续。没看完的内容会在媒体库顶部等着你。如果更想用自己的播放器，可以在“设置”中更改**媒体库在哪里播放**。
- 播放速度从 0.5× 到 4×；**跳过无声部分**会以 4× 速度播放安静的部分。Arroxy 会为每个播放列表或课程分别记住这两项设置。
- 字幕的大小和位置高低都能调，可以加上或去掉深色背景，可以提前或延后；视频有多种语言的字幕时，还能同时显示两种。

  <p>
  <img src="zh-Hans/player-dark.webp" alt="Arroxy 播放器正以 1.5× 速度播放一节绘画课，显示英语和西班牙语字幕；播放器设置已打开，可以看到“跳过无声部分”，以及字幕的大小、垂直位置、深色背景、时间调整和第二种语言">
  </p>

- 可以全屏观看，可以用小窗口悬浮在页面上，也可以在你使用 Arroxy 的其他功能时，只留声音和底部的控制条。
- 播放列表、专辑或课程中的一项播放完后，会自动播放下一项；如果下一项是视频，你有几秒钟时间可以取消。
- AVI 等某些格式无法在 Arroxy 中播放；点一下按钮，就能在你自己的播放器中打开。

</details>

<details open>
<summary><strong><a id="g-courses"></a>🎓 课程和笔记</strong></summary>

- **把文件夹当作课程**：在你添加的文件夹中，Arroxy 会把装有带编号视频的文件夹当作课程，把其中的子文件夹当作单元。如果它判断错了，你可以把任何文件夹设为课程，也可以取消。
- **看过哪些，一目了然**：每节课和整门课程的进度都能看到，点击**继续播放**就能接着看下一课。你也可以自己将某节课标记为已播放或未播放。
- **课程配套文件**，例如 PDF、文档和压缩包，会和所属的课、单元或课程一起显示。PDF 可以在 Arroxy 中打开，支持缩放和搜索；其他文件会在各自的应用中打开。
- **为某个时刻写笔记**：播放视频时点击**笔记**就能写，还可以附带那一刻的画面。你的笔记显示在视频下方，点击一条笔记，就会跳转到对应的时刻。

  <p>
  <img src="zh-Hans/note-dark.webp" alt="一节绘画课停在 5:12，下方正在写一条笔记，已勾选附带那一刻的画面，笔记上方是这节课的 PDF">
  </p>

- **笔记属于你**：每个视频都有一个 Markdown 文件，保存在你选择的文件夹中，例如你的 Obsidian 仓库。Arroxy 只会在文件末尾添加内容，你在文件中所做的更改也会显示出来。

</details>

<details>
<summary><strong>⌨ 命令行</strong></summary>

- 不只是添加链接，下载、设置、预设和登录也都能管理。
- **媒体库也能用**：`arroxy library list` 会列出你拥有的内容，加上 `--go-on` 则会列出可以继续播放的内容；`arroxy folder add ~/Movies` 会添加一个你自己的文件夹。
- `arroxy result list --text "<words>"` 可以查找你的下载中在哪里说到了某些词；`arroxy library note <id> --at 1:23 --text "<your note>"` 会为那一刻写一条笔记，保存在你的笔记文件夹中。
- 用 `--from` 从文件或管道读取链接；用 `--json` 配合脚本。
- 在终端里也有与应用相同的提问和回答；Arroxy 没有运行时也能查看帮助，并会告诉你如何启动它。

</details>

<details open>
<summary><strong><a id="g-settings"></a>⚙ 设置和更新</strong></summary>

- 连接方式可以跟随这台电脑、直接连接，或通过代理（HTTP、HTTPS 或 SOCKS5）。
- **外观由你定**。共有八个主题，白天和夜晚各选一个，强调色、对比度、字体和文字大小都能自己调。Aurora 在深色模式下是北极光，在浅色模式下是阳光灿烂的大海；任何主题都可以换上玻璃效果。
- 16 种语言，默认跟随系统，也可以自己选；显示模式可选“浅色”“深色”或“跟随系统”；文字和控件的大小也可以调整。

  <p>
  <img src="zh-Hans/themes.webp" alt="七个主题下的“下载”界面：Aurora 的深色和浅色模式，以及另外六个主题，每个都是一半深色、一半浅色">
  </p>

- 可以搜索设置，也可以把此设备上的设置恢复为 Arroxy 的默认值。
- **重置 Arroxy** 会清除你勾选的内容：设置、自己的预设、登录信息或下载列表。已下载的文件会保留。
- **日志页面**：哪些操作失败了、Arroxy 等待过什么、配置了哪些工具，都能看到，还可以把其中一行原样发到网上。日志会提到网站名称，但不含标题或链接。
- Arroxy 每小时检查一次自身是否有新版本，在“设置”中打开**更新和工具**时也会立即检查。
- 更新前和更新后都可以查看更新内容，包括你错过的版本；工具无需更新 Arroxy 就能单独更新，并会用 Arroxy 的签名验证。
- **使用你自己的工具**：用你自己的 yt-dlp、gallery-dl 或 FFmpeg，代替 Arroxy 准备的版本。

  <p>
  <img src="zh-Hans/tools-dark.webp" alt="“Arroxy 使用的工具”：yt-dlp、gallery-dl 和 FFmpeg，每个都有“使用你自己的文件”按钮，下方还可以填写你自己的 Tumblr 密钥">
  </p>

</details>

### 💻 不只是给 yt-dlp 套个外壳

大多数下载应用只是一个窗口，替你输入 yt-dlp 命令。Arroxy 不是这样。yt-dlp 命令运行一次就结束了，Arroxy 则把所有下载放在同一个队列里，重启后也不会丢失，应用、`arroxy` 命令和你的 AI 智能体共用这个队列。它会拉开请求的间隔，减轻网站的负担；网站要求放慢时，也会自己等待并重试。yt-dlp 读取不了的链接，它会交给 gallery-dl；你下载过什么，它也都记得。出错时，它会告诉你原因和解决办法，而不是丢给你一大段看不懂的文字。同样是那数千个网站，却不用去学一整页的命令参数。

## <a id="install"></a>📥 安装

| 系统 | 下载 |
| --- | --- |
| Windows | [![Windows 安装程序](https://img.shields.io/badge/Windows-安装程序-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows 免安装版](https://img.shields.io/badge/Windows-免安装版-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![macOS，Apple 芯片](https://img.shields.io/badge/macOS-Apple%20芯片-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![macOS，Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![Linux AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![Linux Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![Linux tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| 校验和 | [![SHA256 校验和](https://img.shields.io/badge/SHA256-校验和-4B5563?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**最新版本的所有文件 →**](https://github.com/Arroxy/arroxy/releases/latest)

Windows 和 Linux 版本适用于 64 位 Intel 和 AMD 处理器（x64）。

- **Windows**：安装程序（Setup）会把 Arroxy 安装到电脑上；免安装版（`Arroxy-win-x64-Portable.exe`）无需安装即可运行，但设置、登录和下载列表与安装版存放在同一位置，不在程序文件旁边。两者都没有签名，因此首次打开时 Windows 可能会发出警告，见 [Windows 首次启动](#windows-first-launch)。
- **macOS**：M 系列芯片的 Mac 选 Apple 芯片版，其他选 Intel 版。打开文件，把 Arroxy 拖到“应用程序”。
- **Linux**：一条命令即可安装 AppImage、添加菜单项，并用该版本的校验和验证文件：

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
  ```

  如果想用 Flatpak：

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
  ```

  没有 `curl`？换成 `wget -qO-` 即可。

安装版、Mac 应用和 AppImage 会自动更新；免安装版无法自动更新，因此会建议你切换到安装版，或下载新文件；`tar.gz` 会告诉你去哪里下载新版本；Flatpak 用 `flatpak update` 更新。

**从 Arroxy 0.7 升级？** Arroxy 可以导入你的设置、预设、下载和“探索”中的登录，导入哪些由你选择。未完成的下载会保持暂停，有些网站需要重新登录。旧版的数据只会读取，不会改动。它也会告诉你如何回到旧版。

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 Windows 首次启动</strong></summary>

第一次打开安装程序或免安装版时，Windows 可能会显示“**Windows 已保护你的电脑**”。Arroxy 的 Windows 版本没有签名，所以 SmartScreen 不认识它的发布者；单凭这一点并不能说明文件有问题。要继续：

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="“Windows 已保护你的电脑”窗口，标出了“更多信息”链接">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="点击“更多信息”后的同一窗口，标出了“仍要运行”按钮">
</p>

1. 点击**更多信息**（More info）。
2. 点击**仍要运行**（Run anyway）。

**智能应用控制**（Smart App Control）是一种更严格的保护，在一些新的 Windows 11 电脑上已开启。开启后，Windows 可能会拒绝运行 Arroxy 或 Arroxy 需要的工具，也不提供**仍要运行**按钮，因为它们没有签名。Arroxy 无法绕过这一限制。

Microsoft Defender 有时也会把未签名的应用标记为威胁。如果它删除了文件，可以在 **Windows 安全中心 › 病毒和威胁防护 › 保护历史记录**中还原。

请只从 Arroxy 的[发布页面](https://github.com/Arroxy/arroxy/releases/latest)下载。如果文件是从别处得到的，请删除它，再到那里重新下载。

| | 安装程序（Setup） | 免安装版 |
| --- | :---: | :---: |
| 需要安装 | 是 | 否：放在哪里都能运行 |
| 自动更新 | 是 | 否：提供安装版或新文件 |
| 出现在“开始”菜单中 | 是 | 否 |
| 卸载 | 在 Windows 设置中卸载 | 在“设置”中关闭**登录时打开 Arroxy**，然后删除文件 |
| 设置、登录和下载列表 | `%LOCALAPPDATA%\Arroxy Core` | `%LOCALAPPDATA%\Arroxy Core` |
| `arroxy` 命令行 | 有 | 无 |

无论卸载哪一种，设置、登录和下载列表都会保留在该文件夹中。如果也想删除它们，请在通知区域菜单中选择**退出 Arroxy**，然后删除 `%LOCALAPPDATA%\Arroxy Core`。

要换到另一台电脑，请在通知区域菜单中选择**退出 Arroxy**，再把该文件夹复制到新电脑的相同位置。你的设置和在 Arroxy 中完成的登录都会一起带过去。下载列表和媒体库也会带过去，但 Arroxy 会区分不同的驱动器，新电脑的驱动器对它来说是另一个：在旧电脑上完成的下载会显示为驱动器未连接，即使你把文件也复制过去了。

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 Linux 首次启动</strong></summary>

上面的安装命令会替你配置好 AppImage。如果想自己运行下载的 AppImage，请先赋予它可执行权限：

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

如果还是打不开，可能是系统缺少 FUSE（`fuse3`，大多数桌面系统都自带）。可以改用不挂载的方式运行：

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

启动一次后，Arroxy 也会出现在你的应用列表中。如需关闭，请使用“设置”中的**在应用列表中显示 Arroxy**。

`tar.gz` 里是同一个应用，只是没有打包成 AppImage，也不需要 FUSE：解压到任意位置即可运行。

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

Linux 版本仅支持 x64，因此无法在树莓派等 ARM 电脑上运行。

</details>

<details>
<summary><strong><a id="check"></a>🔐 校验下载的文件（SHA256）</strong></summary>

每个版本都在 [`SHA256SUMS`](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) 中列出了校验和，可以用来确认文件完整且未被改动：对下载的文件运行适用于你的系统的命令，输出的校验和应与列表中该文件的校验和一致。

- Windows：`certutil -hashfile Arroxy-win-x64-Setup.exe SHA256`
- macOS：`shasum -a 256 Arroxy-mac-arm64.dmg`
- Linux：`sha256sum Arroxy-linux-x64.AppImage`

如果想再确认一下，可以把文件上传到 [VirusTotal](https://www.virustotal.com)。

</details>

## <a id="use"></a>🚀 使用方法

在应用中，把链接粘贴到“下载”的输入框，然后按 Enter。Arroxy 会在队列中显示这个下载，需要你做决定时会询问，完成后它仍留在队列中，归在结束的那一天。想查找、播放和整理你已有的内容，请打开**媒体库**。

<p>
<img src="zh-Hans/downloads-dark.webp" alt="“下载”：粘贴链接的输入框，一个需要你选择的播放列表，一个有 60 个视频、已完成 14 个的播放列表，另外两个正在进行的下载，两个排队中的下载，以及“今天”下方已完成的下载">
</p>

<p>
<img src="zh-Hans/done-dark.webp" alt="“下载”中只显示已完成的下载：今天的四个，其中一个打开了菜单，可以看到“在文件夹中显示”">
</p>

<p>
<img src="zh-Hans/table-dark.webp" alt="以表格显示的同一批下载：每个下载的状态、大小、频道和完成时间">
</p>

在终端里也能做同样的事：Windows 上用 PowerShell 或命令提示符，macOS 和 Linux 上用任意 shell。

| 命令 | 作用 |
| --- | --- |
| `arroxy add "<link>"` | 下载，并显示进度直到完成 |
| `arroxy plan --look-up "<link>"` | 查看链接中的内容，不下载 |
| `arroxy task list` | 列出你的下载 |
| `arroxy library list` | 列出你拥有的内容：已完成的下载和你自己的文件夹 |
| `arroxy --help` | 显示其他所有命令 |

请保留引号：很多链接含有 `&`，而它在终端里有特殊含义。

Windows 安装程序、Linux 安装脚本和 Homebrew cask 会添加 `arroxy` 命令；Mac 应用和 `tar.gz` 会在首次启动时添加。之后请打开新的终端窗口；在 Linux 上，如果仍然找不到该命令，请注销后重新登录。免安装版、Flatpak 和自行下载的 AppImage 不会添加该命令。

## <a id="agent"></a>🤖 交给你的 AI 智能体

在 Windows、macOS 和 Linux 上，你的智能体都能使用 Arroxy。

<p>
<kbd><img src="marks/ClaudeCode.svg" alt="" width="16" height="16"> Claude Code</kbd> &nbsp;
<kbd><img src="marks/Claude.svg" alt="" width="16" height="16"> Claude Desktop</kbd> &nbsp;
<kbd><img src="marks/Codex.svg" alt="" width="16" height="16"> Codex</kbd> &nbsp;
<kbd><img src="marks/GeminiCli.svg" alt="" width="16" height="16"> Gemini CLI</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/GitHubCopilot-light.svg"><img src="marks/GitHubCopilot-dark.svg" alt="" width="16" height="16"></picture> GitHub Copilot</kbd> &nbsp;
<kbd><img src="marks/VSCode.svg" alt="" width="16" height="16"> VS Code</kbd> &nbsp;
<kbd><img src="marks/VSCodium.svg" alt="" width="16" height="16"> VSCodium</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/LMStudio-light.svg"><img src="marks/LMStudio-dark.svg" alt="" width="16" height="16"></picture> LM Studio</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/Grok-light.svg"><img src="marks/Grok-dark.svg" alt="" width="16" height="16"></picture> Grok Build</kbd> &nbsp;
<kbd><img src="marks/Devin.svg" alt="" width="16" height="16"> Devin Desktop</kbd> &nbsp;
<kbd><img src="marks/Zed.svg" alt="" width="16" height="16"> Zed</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/Cline-light.svg"><img src="marks/Cline-dark.svg" alt="" width="16" height="16"></picture> Cline</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/OpenCode-light.svg"><img src="marks/OpenCode-dark.svg" alt="" width="16" height="16"></picture> OpenCode</kbd> &nbsp;
<kbd><picture><source media="(prefers-color-scheme: light)" srcset="marks/Goose-light.svg"><img src="marks/Goose-dark.svg" alt="" width="16" height="16"></picture> Goose</kbd> &nbsp;
<kbd><img src="marks/Kiro.svg" alt="" width="16" height="16"> Kiro</kbd> &nbsp;
<kbd>+ 任何支持 MCP 的应用</kbd>
</p>

- **Claude Code**、**Codex** 或其他编程智能体：把下面这行文字粘贴给它。它会自行添加 Arroxy，并告诉你是否需要重启它；或者请你先安装或更新 Arroxy。

  ```text
  连接到 Arroxy：运行 `arroxy agents prompt`，并按照它输出的内容操作。如果找不到该命令，请尝试 `~/.local/bin/arroxy agents prompt`。如果两者都不行，请告诉我，我需要从 arroxy.com 安装或更新 Arroxy、打开一次，然后重启你。
  ```

  Flatpak 和你自己下载的 AppImage 不会添加 `arroxy` 命令，使用它们时，请改为在 Arroxy 的**智能体**中点击**复制提示词**，再粘贴复制的内容。
- **Claude Desktop**（Windows 和 macOS）、**VS Code**、**VSCodium**、**LM Studio**、**Grok Build** 或 **Kiro**：在 Arroxy 中打开**智能体**，点击对应的按钮。应用会随即打开，并在添加 Arroxy 前征求你的同意。

<p>
<img src="zh-Hans/agents-dark.webp" alt="“智能体”页面：Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio 和 Kiro 各有一个按钮，另有“复制提示词”，供 Claude Code、Codex 等编程智能体使用">
</p>

然后用平常说话的方式告诉它要做什么，例如：

- “从这个播放列表里挑最新的 10 个，下载成 MP3：`<link>`”
- “哪些下载失败了？为什么？现在能下载的就重试一下。”
- “先暂停所有下载，等我说一声再继续。”
- “把我的 Movies 文件夹加到媒体库里，再告诉我绘画课接下来该看哪一课。”
- “我的哪些视频讲到了透视？分别在什么时间？”

Arroxy 不必一直开着：收到智能体的第一个请求就会启动，不会弹出窗口（用 Flatpak 安装的，请先打开 Arroxy）。Windows 免安装版无法连接，请改用安装程序。删除是单独的一步，这样智能体应用每次都能先征求你的同意。智能体在更改 Arroxy 的连接方式（例如改为通过代理连接）之前，或让 Arroxy 改用在你的电脑上找到的 yt-dlp、gallery-dl 或 FFmpeg 之前，也会先询问你。

**手动添加**，适用于其他支持 MCP 的应用：请把下面的内容加到应用设置中的 MCP 服务器里。出现 `you` 的地方，请填写你自己的用户名。**智能体**会显示与你的安装方式完全对应的条目。

在 **VSCodium** 中，请连接你使用的智能体扩展，例如 Cline 或 Roo Code：每个扩展都有自己的 MCP 服务器列表。把[给 Claude Code 和 Codex 用的那行文字](#agent)粘贴给它，或者把下面的内容加到它的 MCP 设置里。

<details>
<summary><strong>Windows</strong></summary>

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

免安装版每次启动都会解压到新的文件夹，因此没有可用的条目，请改用安装程序。

</details>

<details>
<summary><strong>macOS</strong></summary>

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

</details>

<details>
<summary><strong>Linux</strong></summary>

用安装脚本安装的（如果 AppImage 是你自行下载的，请把下方代码块中的最后一个路径换成该文件的路径）：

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

用 Flatpak 安装的（请先打开 Arroxy，再让智能体使用）：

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

使用 `tar.gz` 的（首次启动之后）：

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

</details>

<sub>页面顶部图片中的影片： <a href="https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0">Singularity © Blender Studio, CC BY-SA</a> · <a href="https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95">Spring © Blender Foundation, CC BY</a> · <a href="https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96">Cosmos Laundromat © Blender Foundation, CC BY</a></sub>

## <a id="privacy"></a>🔒 隐私

Arroxy 没有账号系统，你的下载、媒体库和其中的播放记录、预设和登录都保存在你自己的电脑上。它会发送匿名的使用情况报告：法律要求征得同意的地方，会先询问你；在其他地方，报告默认开启。你可以随时关闭。报告内容包括 Arroxy 的版本、安装方式和时间、你的系统和语言、各网站上下载成功的频率、部分下载失败的原因和你当时是否已登录该网站、网站如何回应、Arroxy 是否有网站所要求的内容，以及 Arroxy 工具的配置结果。报告还会说明使用情况，但只列出名称：你使用过的功能和按钮（包括命令行和 AI 智能体应用）、你是否下载过视频、音频、图片或其他文件（只对其他文件报告具体类型，例如 ZIP 或 PDF，绝不包含文件名）、你更改过的设置，以及 Arroxy 向你提出的请求（例如在 GitHub 上加星标或提供反馈）是否显示过、你是否同意。报告绝不包含你的链接、文件、登录信息或设置值。我们的服务器还会统计你所在的国家/地区。反馈只有在你点击“发送”后才会发出，表单会完整显示其中包含的内容；除非你关闭诊断信息，否则其中也包括 Arroxy 日志末尾的内容。添加任何链接前，表单都会先询问你。如果你开启 SponsorBlock，或对你已有的视频使用它，Arroxy 会向 SponsorBlock 的服务器请求一小组 YouTube 视频的信息，再自行从中挑出你的那个，因此该服务器不会得知是哪一个；但它会收到你的 IP 地址。如果你开启“歌词”，或为某首歌曲获取歌词，lrclib.net 会收到该歌曲的标题、艺术家和时长，以及你的 IP 地址。

## <a id="help"></a>💬 帮助和反馈

遇到问题，或者缺少什么功能？可以使用应用侧边栏中的**反馈**，[提交 issue](https://github.com/Arroxy/arroxy/issues)，或到 [Discord](https://discord.gg/ueGvXwQH8y) 上提问。请说明你用的是什么系统，以及做了哪些操作。

捐赠完全自愿，详见 [DONATE.md](../../DONATE.md)。

## <a id="contributing"></a>🤝 参与贡献

[CONTRIBUTING.md](../../CONTRIBUTING.md) 介绍了 Arroxy 的构建方式，以及每项改动都要遵守的规则。[GLOSSARY.md](../../GLOSSARY.md) 收录了 Arroxy 的用语，[DESIGN.md](../../DESIGN.md) 说明了界面的设计。

## <a id="terms"></a>📜 使用条款

Arroxy 会下载你指定的内容。它用于下载你有权下载的内容：属于你自己的内容、任何人都可以复制的内容，以及内容所有者、网站或法律允许你下载的内容。请不要将它用于其他用途，也不要分享或出售你无权分享或出售的内容。

你需要对自己下载的内容及其使用方式负责，并遵守各网站的条款和你所在地的法律。你的脚本和 AI 智能体替你添加的下载也不例外。Arroxy 无法判断你有权下载哪些内容。

Arroxy 是自由软件，不提供担保。在法律允许的范围内，它的开发者不对你如何使用它承担责任。完整说明见[许可证](../../LICENSE)（AGPL 第 15 至 17 条）。

首次在窗口中下载前，Arroxy 会简要显示这些内容，并请你点击**我已了解**；在你点击之前，你在窗口中添加的下载会等待。从 1.4.1 版开始，在终端中、通过脚本、在服务器上或由 AI 智能体添加的下载会立即开始，并会显示一次简短的说明，提醒你注意这些条款；在 1.4.0 版中，请先在运行 Arroxy 的环境中设置 `ARROXY_TERMS=understood`。在终端中运行 `arroxy terms` 可以查看这些内容。

Arroxy 基于 [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[gallery-dl](https://github.com/mikf/gallery-dl) 和 [FFmpeg](https://ffmpeg.org) 构建。Arroxy 参考了 [spotDL](https://github.com/spotDL/spotify-downloader) 的思路来匹配列表中的名称和视频，但没有使用它的任何代码。

## <a id="licence"></a>⚖ 许可证

[GNU AGPL v3 或更高版本](../../LICENSE)。

## <a id="star-history"></a>⭐ Star 历史

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="Arroxy 在 GitHub 上的 Star 数折线图，从第一天到今天">
  </picture>
</a>
