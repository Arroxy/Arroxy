<!-- Translated from README.md at 130f3fd38927a2113f59fbe2653fc7b0194ed1d8. -->

<div align="center">

<img src="../../build/banners/zh-Hant-b56ff292d2.jpg" alt="Arroxy。貼上連結，或直接瀏覽。前方的輸入框已貼上連結，旁邊有「下載」按鈕和最高 8K 的畫質選項。後方的「探索」正開著一個頻道的頁面" width="1200">

# Arroxy

免費的開源下載器，支援 YouTube 和其他數千個網站，內建瀏覽器，也有命令列。適用於 Windows、macOS 和 Linux。

沒有廣告、不必註冊、沒有付費版，也沒有用量限制。

**貼上連結，或交給您的 AI 代理程式**：支援 Claude、Codex、VS Code、LM Studio 等。[一分鐘完成連接 →](#agent)

[**↓ 安裝 Arroxy**](#install) &nbsp;·&nbsp; [**網站**](https://arroxy.com)

<p>
<a href="#agent"><img src="zh-Hant/way-ask-dark.webp" alt="支援 AI 代理程式：Claude、Codex、VS Code 和 LM Studio。一則下載三部電影的請求，以及 Arroxy 下載完畢後代理程式的回覆" width="462"></a>
<a href="#use"><img src="zh-Hant/way-paste-dark.webp" alt="貼上連結：Arroxy 中顯示一部影片的連結，以及從 1080p 到 8K 的解析度選項，每個選項都標示檔案大小" width="368"></a>
</p>

<p>
  <img src="https://img.shields.io/badge/支援%20AI%20代理程式-30363d?style=flat" alt="支援 AI 代理程式" height="22">
  <img src="https://img.shields.io/badge/內建瀏覽器-30363d?style=flat" alt="內建瀏覽器" height="22">
  <img src="https://img.shields.io/badge/登入您的帳戶-30363d?style=flat" alt="登入您的帳戶" height="22">
  <img src="https://img.shields.io/badge/最高%208K-30363d?style=flat" alt="最高 8K" height="22">
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <img src="https://img.shields.io/badge/杜比音訊-30363d?style=flat" alt="杜比音訊" height="22">
  <img src="https://img.shields.io/badge/擷取影片片段-30363d?style=flat" alt="擷取影片片段" height="22">
  <img src="https://img.shields.io/badge/播放清單和頻道-30363d?style=flat" alt="播放清單和頻道" height="22">
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <img src="https://img.shields.io/badge/字幕-30363d?style=flat" alt="字幕" height="22">
  <img src="https://img.shields.io/badge/媒體櫃和播放器-30363d?style=flat" alt="媒體櫃和播放器" height="22">
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <img src="https://img.shields.io/badge/命令列-30363d?style=flat" alt="命令列" height="22">
  <img src="https://img.shields.io/badge/數千個網站-30363d?style=flat" alt="數千個網站" height="22">
</p>

**閱讀語言：** [Deutsch](README.de.md) · [English](../../README.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Nederlands](README.nl.md) · [Polski](README.pl.md) · [Português (Brasil)](README.pt.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [Русский](README.ru.md) · [Українська](README.uk.md) · [简体中文](README.zh.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md)

[Windows 首次啟動](#windows-first-launch) · [Linux 首次啟動](#linux-first-launch) · [驗證下載的檔案](#check)

[![發行版本](https://img.shields.io/github/v/release/Arroxy/arroxy?label=發行版本&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![授權條款](https://img.shields.io/badge/授權條款-AGPL--3.0--or--later-blue)](../../LICENSE) ![語言](https://img.shields.io/badge/語言-16-blue)

[![加入 Discord 社群](https://img.shields.io/badge/加入%20Discord%20社群-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/ueGvXwQH8y)
[![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/arroxy_app)

如果 Arroxy 替您省下了時間，按個 ⭐ 就能讓更多人找到它。

</div>

影片、音樂和其他內容，只要來自 [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) 和 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) 列出的網站，都能下載；連結直接指向的任何檔案也能下載。貼上連結就能取得合適的檔案，也可以在應用程式裡瀏覽，直接下載眼前的頁面。

## 目錄

- [✨ 能做什麼](#features)
- [🧰 完整功能](#everything)
- [📥 安裝](#install)
- [🚀 使用方式](#use)
- [🤖 交給您的 AI 代理程式](#agent)
- [🔒 隱私權](#privacy)
- [💬 說明與意見回饋](#help)
- [🤝 參與貢獻](#contributing)
- [📜 使用條款](#terms)
- [⚖ 授權條款](#licence)
- [⭐ Star 歷史](#star-history)

## <a id="features"></a>✨ 能做什麼

**貼上連結，檔案就到手**。Arroxy 會替您挑好合適的選項，平常下載什麼都不必設定。想自己決定時，每個選項都只要按一下就能更改。

<p>
<img src="zh-Hant/paste-dark.webp" alt="輸入框已貼上一個連結，旁邊有「下載」按鈕、預設集和最高 8K 的畫質選項；下方是進行中和已完成的下載">
</p>

<table>
<tr>
<td width="50%">
<h3>播放清單和頻道</h3>
<p>下載整份播放清單或整個頻道，或只挑您要的影片，還能讓其中幾部改用其他預設集。</p>
<p><a href="#g-lists">播放清單</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableList-dark.webp" alt="一份播放清單，部分影片使用不同的預設集：第一堂課用「4K 影片」，兩堂用「僅音訊」，其餘用「1080p 影片」">
</td>
</tr>
<tr>
<td width="50%">
<h3>各種可用畫質，最高 8K</h3>
<p>影片提供的每種解析度都看得到，無論是 SDR 或 HDR。每個選項都有標示檔案大小。您可以讓預設集代選，也可以自己挑選。</p>
<p><a href="#g-quality">品質</a> · <a href="#g-sound">音訊</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableQuality-dark.webp" alt="正在詢問品質的下載：依解析度和編解碼器列出網站提供的每種大小，分成 SDR 和 HDR，並標出預設集選中的項目">
</td>
</tr>
<tr>
<td width="50%">
<h3>音訊和字幕任您選</h3>
<p>您可以選擇音軌語言，指定杜比或一般音訊，也能只把音訊存成 MP3。影片提供哪些語言的字幕，就能下載哪些。</p>
<p><a href="#g-sound">音訊</a> · <a href="#g-extras">字幕</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableSound-dark.webp" alt="正在詢問音訊和字幕的下載：音訊有七種語言，原始語言是英文，每條音軌都標示位元速率和大小；人工製作的字幕有十二種語言">
</td>
</tr>
<tr>
<td width="50%">
<h3>在應用程式裡瀏覽</h3>
<p>「探索」是內建瀏覽器。開啟網頁，按一下就能下載頁面上的影片等內容。下載清單會顯示在網頁旁。</p>
<p><a href="#g-explore">探索</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableExplore-dark.webp" alt="「探索」正開著頻道的影片頁面，網址旁邊就是「下載」按鈕，頁面旁邊的面板裡是「下載」清單">
</td>
</tr>
<tr>
<td width="50%">
<h3>您有的內容，都在媒體櫃</h3>
<p>下載過的所有內容，和您原有的影片、音樂資料夾集中在一處。用篩選條件找到想要的，直接在 Arroxy 中播放，從上次停下的地方接續。</p>
<p><a href="#g-library">媒體櫃</a> · <a href="#g-player">播放器</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableShelf-dark.webp" alt="媒體櫃：以圖片顯示一張專輯、幾部電影、家庭影片和一門課程，上方是可以接續播放的一門課程和一部影片，旁邊一欄是篩選條件">
</td>
</tr>
<tr>
<td width="50%">
<h3>課程和筆記</h3>
<p>單元有編號的資料夾會顯示為課程，各章、PDF 和您看過的單元一目了然。影片播到任何一刻都能寫筆記，筆記會存進您資料夾中的 Markdown 檔案。</p>
<p><a href="#g-courses">課程和筆記</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableCourse-dark.webp" alt="媒體櫃中的一門繪畫課程：單元分成三章，八個單元已觀看四個，還有一份 PDF 材料清單和「接續播放」按鈕">
</td>
</tr>
<tr>
<td width="50%">
<h3>只下載影片片段</h3>
<p>在時間軸上選擇章節，或輸入開始和結束時間。</p>
<p><a href="#g-extras">片段和字幕</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tablePart-dark.webp" alt="一部繪畫課程影片，正在詢問要下載哪個部分：章節列在時間軸和清單上，也可以輸入開始和結束時間">
</td>
</tr>
<tr>
<td width="50%">
<h3>預設集</h3>
<p>將常用的下載選項存成預設集，包括下載影片或僅下載音訊，以及品質、格式和儲存資料夾。之後可為每項下載挑選預設集，也可讓 Arroxy 依連結自動選用。</p>
<p><a href="#g-profiles">預設集</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableProfiles-dark.webp" alt="「預設集」中的「1080p 影片」：下載內容、最高品質、字幕和資料夾固定在頂端，其他所有選項都在下方的各個區段">
</td>
</tr>
<tr>
<td width="50%">
<h3>替媒體伺服器整理好檔案</h3>
<p>選擇媒體櫃類型，例如「音樂」或「節目」，每項下載都會放進正確的資料夾，並取好正確的名稱。</p>
<p><a href="#g-files">檔案儲存位置</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableLibrary-dark.webp" alt="媒體櫃類型設為「音樂」後，「僅音訊」預設集的儲存位置：專輯資料夾放在演出者資料夾下，檔案名稱以曲目編號開頭">
</td>
</tr>
<tr>
<td width="50%">
<h3>下載好的檔案還能再處理</h3>
<p>在<strong>下載</strong>或<strong>媒體櫃</strong>中，開啟已下載影片旁的<strong>…</strong>選單，就能修剪影片、擷取音訊或轉換影片。</p>
<p><a href="#g-finished">已完成的下載</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/fileConvert-dark.webp" alt="對已完成的影片使用「轉換」：影片編解碼器選了 H.265，並註明副本會儲存在與原檔案相同的資料夾，原檔案維持不變">
</td>
</tr>
<tr>
<td width="50%">
<h3>從任何應用程式下載</h3>
<p>複製連結，再按 Ctrl+Shift+D（Mac 上是 ⇧⌘D），Arroxy 不必開啟視窗就會開始下載。</p>
<p><a href="#g-daily">日常使用</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/tableHotkey-dark.webp" alt="下載快速鍵：Windows 和 Linux 上是 Ctrl+Shift+D，macOS 上是 Shift+Cmd+D。下方的「下載」畫面顯示了用快速鍵啟動的下載項目">
</td>
</tr>
<tr>
<td width="50%">
<h3>交給您的 AI 代理程式</h3>
<p>用平常說話的方式請 Claude、Codex 或其他代理程式下載您想要的內容。代理程式會用 Arroxy 下載，並追蹤每項下載，直到檔案存好。</p>
<p><a href="#agent">一分鐘完成連接</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/agents-dark.webp" alt="「代理程式」畫面：Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio 和 Kiro 各有一個按鈕，另有「複製提示詞」，供 Claude Code、Codex 等程式設計代理程式使用">
</td>
</tr>
<tr>
<td width="50%">
<h3>外觀由您決定</h3>
<p>八個主題中有呈現北極光的 Aurora。您可以為白天和夜晚各選一個，任何主題都能加上玻璃效果，強調色和字型也能自行調整。</p>
<p><a href="#g-settings">設定</a> →</p>
</td>
<td width="50%">
<img src="zh-Hant/themes.webp" alt="七個主題下的「下載」畫面：Aurora 的深色和淺色模式，以及另外六個主題，每個都是一半深色、一半淺色">
</td>
</tr>
</table>

還有更多：

- **登入一次**，就能下載您的帳戶看得到的內容，例如私人影片。登入狀態可以取自您使用的瀏覽器、Cookie 檔案或「探索」。網站可能會限制或停權下載量大的帳戶。
- **任何檔案都能儲存**。貼上直接指向磁碟映像檔、應用程式、壓縮檔或文件的連結，Arroxy 就會原封不動地儲存下來，並保留原本的檔案名稱。如果連結中途失效，已下載的部分會保留：給它同一個檔案的新連結，就會從中斷處繼續；如果網站不支援續傳，則會重新開始。
- **找出影片裡說過的話**。**轉錄稿**可以搜尋您影片中說的話，還能一邊看影片，一邊讀旁邊的文字。
- **下載由您掌控**。您可以暫停、繼續或重試下載。需要您做決定時，Arroxy 會先詢問，等您回答。
- **從命令列使用**，也可以寫進指令碼，或在 AI 代理程式的終端機中執行，下載和選項都與應用程式相同。

## <a id="everything"></a>🧰 完整功能

<details open>
<summary><strong><a id="g-daily"></a>⚡ 日常使用</strong></summary>

- **從任何應用程式下載**。複製連結，再按 Ctrl+Shift+D（Mac 上是 ⇧⌘D），Arroxy 不必開啟視窗就會開始下載。按鍵可以變更；如果桌面環境不允許這種快速鍵，把連結貼到 Arroxy 即可。

  <p>
  <img src="zh-Hant/hotkey-dark.webp" alt="下載快速鍵，在 Windows 和 Linux 上是 Ctrl+Shift+D，在 macOS 上是 Shift+Cmd+D；旁邊是用它在「下載」中開始的下載">
  </p>

- **複製的連結會等著您**。在其他應用程式複製的連結會自動填入新下載的輸入框，隨時可以查詢，也可以復原。
- **到處都能貼上**：在視窗任何地方按 Ctrl+V（Mac 上是 ⌘V）。也可以把任何文字貼到**多個連結**，或把 `.txt`、`.csv`、`.html` 或書籤檔案拖曳進去：連結會依網站分類，不要的取消勾選就好。
- **關閉視窗後仍會繼續執行**，在支援的桌面環境中會留在通知區域（Mac 上是選單列），也可以在您登入電腦時自動開啟。
- **結束或更新都不會遺失下載**：下載會先暫停，下次啟動時再繼續。
- **通知**會在下載需要您處理時提醒您。

</details>

<details open>
<summary><strong><a id="g-quality"></a>🎞 品質和格式</strong></summary>

- 最高 8K，並採用最高影格速率；偏好 HDR 的話也可以優先選用。
- **選擇品質**：依解析度和編解碼器列出影片提供的每種大小，分成 SDR 和 HDR，並標出預設集選中的項目；按一下**為什麼選這個？**，就能看到決定因素。

  <p>
  <img src="zh-Hant/quality-dark.webp" alt="正在詢問品質的下載：依解析度和編解碼器列出網站提供的每種大小，分成 SDR 和 HDR，並標出預設集選中的項目">
  </p>

- MP4、MKV 或 WebM，只要網站提供該編解碼器，就不需要轉換。
- **想要的編解碼器，網站沒有也沒關係**：選擇 AV1、VP9、H.264 或 H.265，再開啟**網站未提供時進行轉換**，Arroxy 就會在下載後轉換成 H.264、H.265 或 AV1，可以的話會使用顯示卡。「適用於電視」和「分享用」的預設集已經這樣設定好了。

  **只針對一部影片**，用「先選擇」：選好編解碼器並勾選「轉換」，凡是網站沒有提供該編解碼器的大小，都會標示是從哪種編解碼器轉換的。

  <p>
  <img src="zh-Hant/convert-dark.webp" alt="單一影片的選項：編解碼器選了 H.265，並勾選「網站沒有時轉換為 H.265」；每種大小都會是 H.265 檔案，卡片上標示「由 AV1 轉換」、「由 VP9 轉換」等字樣">
  </p>

  <details>
  <summary><strong>在預設集或「設定」裡設定一次就好</strong></summary>

  **在預設集裡**：套用到使用該預設集的所有下載。

  <p>
  <img src="zh-Hant/codec-dark.webp" alt="「1080p 影片」預設集的畫面選項：影片編解碼器選了 H.265，已開啟「網站未提供時進行轉換」，下方是轉換品質和轉換速度">
  </p>

  **在設定 › 影片與音訊裡**：套用到所有下載，除非預設集另有設定。

  <p>
  <img src="zh-Hant/encoding-dark.webp" alt="「設定」的「影片與音訊」頁面中，套用到所有下載的畫面選項：影片編解碼器選了 H.265，已開啟「網站未提供時進行轉換」，下方是轉換品質和轉換速度">
  </p>

  </details>
- **最高影格速率由您決定**：網站只有更高的影格速率時，Arroxy 可以把它降到您設定的數值，新的下載和已完成的下載都可以。
- 轉換品質和轉換速度都用白話說明，可使用處理器或顯示卡（NVIDIA、Intel、AMD、Apple）。
- 如實標示格式的狀況：AI 提升解析度、增強位元速率、已損壞或有浮水印。只要有其他格式可用，就會略過 AI 提升解析度的格式。
- 如果登入後能取得更好的品質或原始檔案，會通知您。

</details>

<details>
<summary><strong><a id="g-sound"></a>🔊 音訊</strong></summary>

- **僅音訊**可存成 MP3、M4A、Opus、FLAC 或 WAV，也可以保留網站提供的格式；品質可選最佳、最小檔案或無損。
- 影片若提供杜比音軌或環繞音效音軌，也能下載。

  <p>
  <img src="zh-Hant/sound-dark.webp" alt="正在詢問音訊和字幕的下載：音訊有七種語言，原始語言是英文，每條音軌都標示位元速率和大小；人工製作的字幕有十二種語言">
  </p>

  <p>
  <img src="zh-Hant/dolby-dark.webp" alt="一場演唱會，正在詢問要下載哪種音訊：Opus、AAC、Dolby Digital Plus 和 Dolby Digital 音軌">
  </p>

- **一個檔案收錄多種語言的音訊**，每種語言各有一條音軌；預設選用您的語言，沒有的話就用原始語言。除非您指定，否則會略過 AI 配音和口述影像音軌。
- **穩定音量**（網站提供的音量平衡版本）和**均衡響度**。
- 音樂和 Podcast 使用方形封面。
- **適合播放器的歌曲標籤**：同一張專輯的歌曲會歸在一起；如果網站有提供，日期會顯示為歌曲的發行日；來自演出者本人頻道的音樂影片，標題可以只保留歌名。

</details>

<details>
<summary><strong><a id="g-extras"></a>📝 字幕和附加內容</strong></summary>

- 字幕可存成 SRT、WebVTT、ASS 或 LRC，人工製作或自動產生的都可以；影片有的語言都能選，也可以直接勾選特定的字幕軌。
- **字幕的儲存方式**：內嵌於影片、另存為單獨檔案（放在影片旁或字幕資料夾中），或兩者都要；選擇**僅在「轉錄稿」中**，就只保留字幕的文字，可以在**轉錄稿**分頁中閱讀，也可以在**轉錄稿**頁面中搜尋。**僅字幕**則只下載字幕。
- **取得字幕**：為您已有的影片取得字幕。選好語言，Arroxy 就會把字幕檔案放在影片旁、內嵌於影片，或只保留文字供您閱讀，不必重新下載影片。
- **播放時顯示字幕**：開啟後，大多數播放器會自動顯示影片中內嵌的第一種語言的字幕。
- **SponsorBlock**：贊助片段、片頭和其他部分可以保留、標記為章節，或直接剪掉。
- 只下載影片的一部分：在時間軸上選擇章節，或輸入時間；可以在最近的關鍵影格剪輯，也可以精確剪輯。

  <p>
  <img src="zh-Hant/part-dark.webp" alt="一部繪畫課程影片，正在詢問要下載哪個部分：章節列在時間軸和清單上，也可以輸入開始和結束時間">
  </p>

- 標籤、章節和封面會寫入檔案；縮圖和說明也可以另存成檔案。
- **歌詞**：開啟後，會為下載的歌曲取得歌詞。歌曲所在的網站有歌詞就用網站的，沒有就到 [lrclib.net](https://lrclib.net) 查詢；歌詞會寫入歌曲的標籤，並在歌曲旁存成 `.lrc` 檔案。用**從 lrclib.net 取得歌詞**可以為您已有的歌曲加上歌詞。
- 清單的下載旁可附上播放清單檔案（`.m3u`）。
- **用文字看影片裡說了什麼**：已完成的影片或音訊下載都有**轉錄稿**分頁。按一下**取得轉錄稿**，Arroxy 就會儲存網站字幕的文字和時間，不必重新下載影片。您可以在其中尋找字詞、複製文字，或將其另存為文字或字幕；您的 AI 代理程式也能讀取。
- **轉錄稿**有自己的頁面，可以搜尋您下載的內容和您自己資料夾的字幕中說過的所有話，連名稱和說明也能搜尋。在那裡開啟影片，文字就在旁邊：按一下某一行，就能從那裡播放、複製它，或儲存到您的筆記。**匯出**可以複製或儲存全文。
- **依章節分割下載**，每章各存成一個編號檔案，也可以同時保留完整檔案。

</details>

<details open>
<summary><strong><a id="g-lists"></a>📋 播放清單、頻道和清單</strong></summary>

- 播放清單、頻道（影片、Shorts、過去的直播、Podcast 節目、播放清單）、專輯、合輯、喜歡的影片、稍後觀看、搜尋結果、節目、動態消息、圖庫和貼文。
- 從 YouTube Music 上的 Podcast 頁面，或頻道的「Podcast 節目」分頁下載時，每個節目都有自己的資料夾。
- 清單裡還有清單時，例如頻道的播放清單或演出者的專輯，會逐一展開。
- **清單中的影片**會先詢問您：只要這部影片，還是整份清單。
- 選擇要下載幾個、哪些、依什麼順序；也可以自己勾選，並讓其中幾個改用其他預設集。

  <p>
  <img src="zh-Hant/list-dark.webp" alt="一份播放清單，正在詢問要下載哪些影片：已勾選五堂課，全部使用同一個預設集，按鈕顯示「下載 5 部影片」">
  </p>

  <p>
  <img src="zh-Hant/perItem-dark.webp" alt="同一份播放清單，部分影片使用不同的預設集：第一堂課用「4K 影片」，兩堂用「僅音訊」，其餘用「1080p 影片」">
  </p>

- **清單篩選條件**：只保留特定日期範圍、長度或語言的內容，排除直播或只留下直播，也可以只下載最前面幾項您還沒有的。

  <p>
  <img src="zh-Hant/filters-dark.webp" alt="播放清單的提問，已展開清單選項：長度、日期、觀看次數、頻道分頁和要保留的部分">
  </p>
- **下載**旁有一行文字，說明每部影片會以什麼品質和格式儲存，例如「最高 1080p，MP4」。
- **以您的語言顯示 YouTube 標題**：從播放清單、頻道或搜尋結果中選擇時，您會看到上傳者以您的 Arroxy 介面語言撰寫的標題，也可以在「設定」中改選其他語言。檔案仍保留原標題。
- 您已經有的不會重複下載。您加入媒體櫃的資料夾中的檔案也算在內，只要檔案的標籤中有影片的連結。
- 長清單會分批列出，可以按**列出更多**和**全部列出**；要開始的下載數量非常多時，Arroxy 會先詢問您。

</details>

<details>
<summary><strong><a id="g-explore"></a>🧭 探索</strong></summary>

- 在 Arroxy 裡瀏覽 YouTube 或任何網站，用您的預設集下載目前的影片、清單或頻道；按**下載**旁的箭頭可以改用其他預設集。

  <p>
  <img src="zh-Hant/explore-dark.webp" alt="「探索」正開著頻道的影片頁面，網址旁邊就是「下載」按鈕，頁面旁邊的面板裡是「下載」清單">
  </p>

- 在頁面的連結上按一下滑鼠右鍵即可下載。
- 您的下載會顯示在網頁旁的面板裡，可以放在右側或左側，也可以疊在網頁之上。
- 網址列可以開啟網址，也可以用您選擇的搜尋引擎搜尋。
- 直接在工具列縮放網頁，從 25% 到 500%。
- 依網站查看和移除「探索」的 Cookie。
- 按一下就能在網頁上**封鎖廣告**（預設為關閉）。
- 網頁本身的下載也會交給 Arroxy，存進您的資料夾；「探索」同樣會依照 Arroxy 的連線設定。
- 起始頁會列出您最常下載的網站。

</details>

<details open>
<summary><strong>🌐 網站</strong></summary>

- 支援 [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) 和 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) 列出的數千個網站，並針對 YouTube、Bandcamp、Bluesky、DeviantArt、Facebook、Imgur、Instagram、Pixiv、Reddit、SoundCloud、TikTok、Tumblr、Vimeo 和 X 做了專門處理。
- **圖片和貼文**，不再只有影片和音訊：除了 yt-dlp，現在還加入 gallery-dl，圖片網站、圖庫和社群貼文也能下載。一個下載器無法讀取連結時，就換下一個試試。
- **各網站的登入分開設定**：每個網站的登入來自哪裡（瀏覽器設定檔、Cookie 檔案或「探索」），以及何時使用：僅在需要時、也用於取得更好的檔案，或用於每次下載。

  <p>
  <img src="zh-Hant/sites-dark.webp" alt="「網站」中設定了三個網站：YouTube 的登入來自「探索」，也用於取得更好的檔案；Instagram 使用「圖片」預設集；TikTok 使用「分享用」預設集">
  </p>
- **Facebook 貼文中的圖片**：可以全部下載，也可以用某張相片的連結只下載那一張。目前還不支援下載整本相簿或整個個人檔案。
- 內嵌在網頁裡的影片：貼上網頁連結，就能下載影片。
- 自動移除連結中的追蹤參數。
- 網站拒絕下載時，Arroxy 會用白話說明原因：國家/地區限制、防拷保護、年齡驗證、會員限定，或內容已移除。

</details>

<details>
<summary><strong><a id="g-profiles"></a>🎛 預設集</strong></summary>

- 內建預設集涵蓋影片（最佳品質、4K 到 480p、檔案較小的 AV1）、適用於電視、分享用、僅音訊、僅字幕、轉錄稿、圖片、文件和全部。

  <p>
  <img src="zh-Hant/profiles-dark.webp" alt="新增列的預設集選單：預設集分欄顯示，有影片用的、適用於電視的，還有僅音訊、僅字幕或僅圖片的">
  </p>

- **每個連結都用合適的預設集**：音樂和 Podcast 存成音訊，圖片存成圖片；網站用您為它指定的預設集，其他連結都用您平常的預設集。**設定 › 連結的預設集**會列出哪些連結用哪個預設集，您可以變更；如果您用過 1.3 之前的 Arroxy，請在那裡開啟這項功能。
- 可以建立自己的預設集，加以分組、設定圖示；內建的預設集可以建立複本、隱藏或重設。

  <p>
  <img src="zh-Hant/editor-dark.webp" alt="「預設集」中的「1080p 影片」：下載內容、最高品質、字幕和資料夾固定在頂端，其他所有選項都在下方的各個區段">
  </p>

- 按一下預設集下方的**僅限這次**，就能調整這次新增的下載選項，原有的預設集維持不變。
- 預設集沒有設定的選項會採用**您的預設值**；任何選項都可以設為**每次詢問**。
- 您常改的幾個選項會排在最前面，您也可以自己挑一些來釘選。其餘的用搜尋就能找到，打錯字也沒關係。
- 每個選項都會顯示來源：自動、您的預設值、預設集，或此下載。
- 變更某項下載的選項後，可以更新它的預設集，也可以另存為新預設集。
- 編輯預設集時，佇列中的下載會保留原本的選項。

</details>

<details open>
<summary><strong><a id="g-files"></a>📁 檔案儲存位置</strong></summary>

- **替媒體伺服器整理好檔案**：選擇媒體櫃類型（音樂、Podcast 節目、節目、電影、課程、頻道等），每項下載都會放進各自的資料夾，並取好對應的名稱，例如 `Artist/Album/03 Title`，需要時還會附上 `.nfo` 資訊檔和封面。媒體櫃類型只決定檔案存放在磁碟上的哪個位置；無論是哪種類型，**媒體櫃**頁面都會顯示您的檔案。

  <p>
  <img src="zh-Hant/library-dark.webp" alt="媒體櫃類型設為「音樂」後，「僅音訊」預設集的檔案儲存位置：專輯資料夾放在演出者資料夾下，檔案名稱由曲目編號和曲名組成，範例為 An artist/An album/03 A track">
  </p>
- 每種下載都有自己的資料夾，也可以全部放在同一個資料夾。
- 檔案名稱由您決定，可用的欄位有標題、上傳者、日期、解析度、清單標題、清單中的位置、節目、季和集等，也可以依頻道、專輯或節目建立資料夾；或在**先選擇**中自己為單一檔案命名。
- 名稱已被使用時會換一個新的，太長時會自動縮短。
- 資料夾所在的磁碟機未連接或已滿時，下載會等待，不會失敗。

</details>

<details>
<summary><strong>⏯ 下載和控制</strong></summary>

- 暫停、繼續、立即開始、回到排隊位置、重試和取消，也可以一次暫停所有下載。
- **一次處理數千個連結或下載**：貼上、勾選、暫停、繼續和移除都很快；視窗會先顯示最前面的下載，其餘的繼續載入。
- **一份清單看全部**：正在進行的下載、需要您處理的下載，以及依完成日期分組的下載，都在**下載**裡。
- 可以搜尋下載項目，顯示全部，也可以只看需要您處理、進行中、已完成或已取消的下載；還能依網站、類型或結束時間篩選。
- 以卡片顯示，視窗夠寬時也可以用表格：選擇要顯示的欄，移動欄位、調整欄寬，並依名稱、狀態、進度、大小、品質、頻道、網站、資料夾或日期排序。
- 第三種檢視方式**排隊中**：顯示每個網站接下來輪到哪個下載，以及它為什麼在等。網站拒絕 Arroxy 的要求時，會由一項下載代表所有下載再次嘗試。
- 選取多項下載一起操作，例如為尚未開始的下載變更資料夾。
- 在下載上按一下滑鼠右鍵可以開啟它的選單；選取多項下載後按右鍵，可以看到能對它們一起進行的操作。
- 新增但不開始。
- 在您選擇的時間（例如夜間）開始下載，並讓電腦在下載完成後進入睡眠模式。
- **所有下載共用一個速度限制**：單一下載可以用滿速限允許的頻寬。調整速限後，正在進行的下載會在幾秒內套用新上限，不必重新開始。某些串流，以及您自己的 yt-dlp 或 gallery-dl，可能不會遵守此限制。
- 為單一下載項目或整個播放清單單獨設定速度限制。
- 每項下載的詳細資料：檔案、選項（等待時可以變更）和步驟。
- 只要網站提供，下載開始前就能在表格中看到確切的大小。
- 顯示每個下載的剩餘時間，以及全部下載的總剩餘時間。
- 每次等待都會說明原因：等候下載名額、連線問題、磁碟機已滿或未連接、網站要求放慢速度，或需要登入。
- **下載會自己等待，再自動繼續**：等連線恢復，或等尚未公開的影片上線。
- **連不上網站？** 如果網站沒有回應，而您的電腦上正在執行 Proxy 應用程式，Arroxy 會在該下載中建議使用這個 Proxy。按一下就會透過它嘗試連線到網站，只有網站回應了，Arroxy 才會切換。
- 自動重試，每次等待的時間會逐漸拉長；如果某項下載持續一天都以同樣的方式失敗，就會停止；如果該網站的其他下載能成功，就會提早停止。要嘗試多久由您選擇。
- 因相同原因卡住的下載會合併成一列，用一個按鈕就能全部處理；失敗的下載按一下就能重試。
- 按一下失敗下載上的**回報問題**，就會開啟意見回饋表單，裡面已註明是哪個下載；不需要帳戶。
- 可以設定**同時下載數**、**同時查詢的連結數**和**同時轉換數**；在**網站限制**中，還可以為每個網站設定同時下載多少項、連結之間的間隔，以及每小時多少個連結。

</details>

<details>
<summary><strong><a id="g-finished"></a>✅ 已完成的下載</strong></summary>

- 完成後仍會留在**下載**中，依結束日期分組，檔案也會顯示在[媒體櫃](#g-library)中。
- 查看今天、最近 7 天或最近 30 天的下載，並依最新、最舊、最大或名稱排序。
- 在資料夾中顯示、開啟、複製路徑或連結、在網站上開啟、重新下載，或把檔案移到資源回收筒或垃圾桶。
- **下載好的檔案還能再處理**。在**下載**或**媒體櫃**中，已完成的影片或歌曲的 **…** 選單裡有**修剪**、**擷取音訊**和**轉換**（把影片轉換成 H.264、H.265 或 AV1），它們會在檔案旁建立複本。在**下載**中，您也可以均衡響度、變更容器格式（例如從 MKV 改成 MP4），或剪掉 YouTube 影片中的贊助片段；這些操作會更動檔案本身，舊檔案則會移到資源回收筒或垃圾桶。

  在終端機中，`arroxy result list` 會列出您的檔案，下面這行命令則會從其中一個檔案擷取一分鐘，另存成複本：`arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`

  <p>
  <img src="zh-Hant/fileMenu-dark.webp" alt="已完成影片的選單：「修剪」、「擷取音訊」和「轉換」，「變更此檔案」底下還有「響度」、「變更容器格式」、「內嵌」和「SponsorBlock」">
  </p>

  <p>
  <img src="zh-Hant/fileConvert-dark.webp" alt="對已完成的影片使用「轉換」：影片編解碼器選了 H.265，並註明副本會儲存在與原檔案相同的資料夾，原檔案維持不變">
  </p>

- 下載完成後，可以在 5 秒後自動從清單中移除，檔案則會保留在磁碟上和媒體櫃中。

</details>

<details open>
<summary><strong><a id="g-library"></a>📚 媒體櫃</strong></summary>

- **下載過的所有內容，集中在一處**，即使早已不在**下載**中也找得到：每部影片、每首歌曲或每份文件只顯示一次，每份播放清單、每張專輯或每個頻道則合為一項，並列出其中有什麼、缺少什麼。按一下按鈕，就能補齊其餘內容。
- 可以用圖片或表格顯示，並依類型、網站、時間、您的資料夾，以及有沒有轉錄稿來篩選。搜尋可以找到標題、演出者或檔案。
- **您原有的資料夾**：在篩選條件的**您的資料夾**下方，加入存有影片或音樂的資料夾，其中的檔案就會和您的下載一起顯示。Arroxy 絕不會變更其中的任何內容。那裡的檔案有變動時，按一下**同步**即可。
- **每項內容的詳細資料**：它的播放器、檔案、來自哪項下載和哪個頻道、屬於哪些播放清單，以及用它製作了什麼。
- **移出媒體櫃**會隱藏內容，直到您將它移回，檔案則會保留。**移到垃圾桶**會先說明哪些會移走、哪些會保留；您自己資料夾中的檔案一律保留。

</details>

<details open>
<summary><strong><a id="g-player"></a>▶ 播放器</strong></summary>

- **在 Arroxy 中播放影片和音樂**，從上次停下的地方接續。播到一半的內容會在媒體櫃頂端等著您。如果想用自己的播放器，請在「設定」中變更**媒體櫃內容的播放位置**。
- 播放速度從 0.5× 到 4×，還有**略過靜音**，會以 4× 速度播放安靜的部分。Arroxy 會為每份播放清單或每門課程分別記住這兩項設定。
- 字幕的大小和高度隨您調整，可以加上深色背景，也可以提早或延後顯示；影片有兩種語言的字幕時，還能同時顯示。

  <p>
  <img src="zh-Hant/player-dark.webp" alt="Arroxy 的播放器正以 1.5× 播放一堂繪畫課，顯示英文和西班牙文字幕，並開啟了播放器設定：「略過靜音」，以及字幕的大小、高度、背景、時間調整和第二種語言">
  </p>

- 可以全螢幕播放、在頁面上用小視窗播放，或只留音訊，在底部顯示控制列，讓您在 Arroxy 中做其他事。
- 播放清單、專輯或課程中的一項播完後，會接著播放下一項；下一項如果是影片，開始前有幾秒可以取消。
- AVI 等部分格式無法在 Arroxy 中播放，按一個按鈕就能在您自己的播放器中開啟。

</details>

<details open>
<summary><strong><a id="g-courses"></a>🎓 課程和筆記</strong></summary>

- **把資料夾當成課程**：在您加入的資料夾中，如果某個資料夾裡是有編號的影片，Arroxy 會把它視為課程，其中的資料夾則視為各章。如果判斷錯了，您可以把任何資料夾設為課程，或取消設定。
- **看過哪些，一目了然**，每個單元和整門課程的進度都看得到；按一下**接續播放**，就會播放下一個單元。您也可以自己將單元標示為已播放或未播放。
- **單元隨附的檔案**，例如 PDF、文件和壓縮檔，會顯示在所屬的單元、章或課程中。PDF 可以在 Arroxy 中開啟，並能縮放和搜尋；其他檔案會在各自的應用程式中開啟。
- **為某個時刻寫筆記**：播放影片時按一下**筆記**就能開始寫，也可以附上當時的畫面。您的筆記會列在影片下方，按一下就能跳到那個時刻。

  <p>
  <img src="zh-Hant/note-dark.webp" alt="一堂繪畫課停在 5:12，下方正在寫筆記，已勾選附上當時的畫面，上方是這個單元的 PDF">
  </p>

- **您的筆記屬於您**：每部影片都有一個 Markdown 檔案，放在您選擇的資料夾中，例如您的 Obsidian 儲存庫。Arroxy 只會在檔案末尾加入內容，您在檔案中所做的變更也會顯示在 Arroxy 中。

</details>

<details>
<summary><strong>⌨ 命令列</strong></summary>

- 不只能新增連結，下載、設定、預設集和登入也都能管理。
- **媒體櫃也能用**：`arroxy library list` 會列出您有的內容，加上 `--go-on` 則會列出可以接續播放的內容；`arroxy folder add ~/Movies` 會加入您自己的資料夾。
- `arroxy result list --text "<words>"` 會找出您的下載中哪裡說到某些字詞，`arroxy library note <id> --at 1:23 --text "<your note>"` 則會為那個時刻寫下筆記，存進您的筆記資料夾。
- 用 `--from` 從檔案或管線讀取連結；用 `--json` 搭配指令碼。
- 在終端機裡也有與應用程式相同的提問和回答；Arroxy 沒有執行時也能查看說明，並會告訴您如何啟動它。

</details>

<details open>
<summary><strong><a id="g-settings"></a>⚙ 設定和更新</strong></summary>

- 連線方式可以與這台電腦相同、直接連線，或透過 Proxy（HTTP、HTTPS 或 SOCKS5）。
- **外觀由您決定**。共有八個主題，白天和晚上各選一個，強調色、對比、字型和文字大小都能自己調整。Aurora 在深色模式是北極光，在淺色模式是陽光燦爛的大海；任何主題都能換上玻璃效果。
- 16 種語言，預設依照系統語言，也可以自行選擇；顯示模式可選「淺色」、「深色」或「與系統相同」；文字和控制項的大小也能調整。

  <p>
  <img src="zh-Hant/themes.webp" alt="七個主題下的「下載」畫面：Aurora 的深色和淺色模式，以及另外六個主題，每個都是一半深色、一半淺色">
  </p>

- 可以搜尋設定，也可以把此裝置的設定還原成 Arroxy 原本的設定。
- **重設 Arroxy** 會清除您勾選的內容：設定、自己的預設集、登入資訊或下載清單。已下載的檔案會保留。
- **記錄頁面**：哪些地方失敗了、Arroxy 等待過什麼、準備了哪些工具，都看得到，還可以把其中一行原封不動貼到網路上。記錄會提到網站名稱，但不含標題或連結。
- Arroxy 每小時檢查一次自己是否有新版本，在「設定」中開啟**更新與工具**時也會立即檢查。
- 更新前和更新後都可以查看新功能，包括您錯過的版本；工具不必等 Arroxy 推出新版就能更新，並會以 Arroxy 的簽章驗證。
- **使用您自己的工具**：用您自己的 yt-dlp、gallery-dl 或 FFmpeg，取代 Arroxy 準備的版本。

  <p>
  <img src="zh-Hant/tools-dark.webp" alt="「Arroxy 使用的工具」：yt-dlp、gallery-dl 和 FFmpeg，每個都有「使用您自己的檔案」按鈕，另有一個欄位可填入您自己的 Tumblr 金鑰">
  </p>

</details>

### 💻 不只是幫 yt-dlp 套個介面

大多數下載應用程式只是一個視窗，替您輸入 yt-dlp 命令。Arroxy 不一樣。yt-dlp 命令執行一次就結束了，Arroxy 則把所有下載放在同一個佇列裡，重新啟動後也還在，應用程式、`arroxy` 命令和您的 AI 代理程式都共用這個佇列。它會拉開要求的間隔，減輕網站的負擔；網站要它放慢時，也會自己等待再重試。yt-dlp 讀不了的連結，它會交給 gallery-dl；您下載過什麼，它也都知道。出錯時，它會告訴您原因和解決方法，而不是丟給您一大串看不懂的文字。同樣是那數千個網站，卻不必去學一整頁的命令參數。

## <a id="install"></a>📥 安裝

| 系統 | 下載 |
| --- | --- |
| Windows | [![Windows 安裝程式](https://img.shields.io/badge/Windows-安裝程式-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows 免安裝版](https://img.shields.io/badge/Windows-免安裝版-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![macOS，Apple 晶片](https://img.shields.io/badge/macOS-Apple%20晶片-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![macOS，Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![Linux AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![Linux Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![Linux tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| 總和檢查碼 | [![SHA256 總和檢查碼](https://img.shields.io/badge/SHA256-總和檢查碼-4B5563?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**最新版本的所有檔案 →**](https://github.com/Arroxy/arroxy/releases/latest)

Windows 和 Linux 版本適用於 64 位元的 Intel 和 AMD 處理器（x64）。

- **Windows**：安裝程式（Setup）會把 Arroxy 安裝到電腦上；免安裝版（`Arroxy-win-x64-Portable.exe`）不必安裝就能執行，但設定、登入和下載清單會存放在與安裝版相同的位置，而不是程式檔旁邊。兩者都沒有簽章，因此第一次開啟時 Windows 可能會發出警告，請參閱 [Windows 首次啟動](#windows-first-launch)。
- **macOS**：M 系列晶片的 Mac 請選 Apple 晶片版，其他機型選 Intel 版。開啟檔案，把 Arroxy 拖曳到「應用程式」。
- **Linux**：一行命令就能安裝 AppImage、加入選單項目，並用該版本的總和檢查碼驗證檔案：

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
  ```

  想改用 Flatpak 的話：

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
  ```

  沒有 `curl`？改用 `wget -qO-` 即可。

安裝版、Mac 應用程式和 AppImage 會自動更新；免安裝版無法自動更新，因此會建議您切換到安裝版，或下載新檔案；`tar.gz` 會告訴您到哪裡下載新版本；Flatpak 則用 `flatpak update` 更新。

**從 Arroxy 0.7 升級嗎？** Arroxy 會移轉您的設定、預設集、下載和「探索」中的登入，要移轉哪些由您選擇。未完成的下載會保持暫停，有些網站需要重新登入。舊版的資料只會讀取，不會更動。它也會說明如何回到舊版。

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 Windows 首次啟動</strong></summary>

第一次開啟安裝程式或免安裝版時，Windows 可能會顯示「**Windows 已保護您的電腦**」。Arroxy 的 Windows 版本沒有簽章，所以 SmartScreen 不認得它的發行者；光憑這一點並不代表檔案有問題。若要繼續：

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="「Windows 已保護您的電腦」視窗，標出了「其他資訊」連結">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="按下「其他資訊」後的同一個視窗，標出了「仍要執行」按鈕">
</p>

1. 按一下**其他資訊**（More info）。
2. 按一下**仍要執行**（Run anyway）。

**智慧型應用程式控制**（Smart App Control）是更嚴格的保護，在部分新的 Windows 11 電腦上已開啟。開啟時，Windows 可能會拒絕執行 Arroxy 或 Arroxy 需要的工具，也不提供**仍要執行**按鈕，因為它們沒有簽章。Arroxy 無法繞過這項限制。

Microsoft Defender 有時也會把未簽章的應用程式標示為威脅。如果檔案被它移除，可以到 **Windows 安全性 › 病毒與威脅防護 › 保護歷程記錄**還原。

請只從 Arroxy 的[發行頁面](https://github.com/Arroxy/arroxy/releases/latest)下載。如果檔案是從其他地方取得的，請將它刪除，再到那裡重新下載。

| | 安裝程式（Setup） | 免安裝版 |
| --- | :---: | :---: |
| 需要安裝 | 是 | 否：放在哪裡都能執行 |
| 自動更新 | 是 | 否：提供安裝版或新檔案 |
| 出現在「開始」功能表 | 是 | 否 |
| 解除安裝 | 從 Windows 的設定解除安裝 | 在「設定」中關閉**登入時開啟 Arroxy**，再刪除檔案 |
| 設定、登入和下載清單 | `%LOCALAPPDATA%\Arroxy Core` | `%LOCALAPPDATA%\Arroxy Core` |
| `arroxy` 命令列 | 有 | 無 |

不論解除安裝哪一種，設定、登入和下載清單都會留在該資料夾中。如果也想一併移除，請在系統匣選單中選擇**結束 Arroxy**，再刪除 `%LOCALAPPDATA%\Arroxy Core`。

要換到另一台電腦時，請在系統匣選單中選擇**結束 Arroxy**，再把該資料夾複製到新電腦的相同位置。您的設定和在 Arroxy 中完成的登入都會一起帶過去。下載清單和媒體櫃也會，但 Arroxy 會區分不同的磁碟機，對它來說，新電腦的磁碟機是另一個：在舊電腦上完成的下載會顯示為磁碟機未連接，即使您把檔案也複製過去了。

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 Linux 首次啟動</strong></summary>

上面的安裝命令會替您設定好 AppImage。如果想自行執行下載的 AppImage，請先賦予執行權限：

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

如果還是打不開，可能是系統缺少 FUSE（`fuse3`，大多數桌面環境都有）。可以改用不掛載的方式執行：

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

啟動一次後，Arroxy 也會出現在您的應用程式清單中。若要關閉，請使用「設定」中的**在應用程式清單中顯示 Arroxy**。

`tar.gz` 裡是同一個應用程式，只是沒有包成 AppImage，也不需要 FUSE：解壓縮到任何位置就能執行。

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

Linux 版本僅支援 x64，因此無法在 Raspberry Pi 等 ARM 電腦上執行。

</details>

<details>
<summary><strong><a id="check"></a>🔐 驗證下載的檔案（SHA256）</strong></summary>

每個版本都會在 [`SHA256SUMS`](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) 中列出總和檢查碼，讓您確認檔案完整且未經更動：對下載的檔案執行適用於您系統的命令，顯示的總和檢查碼應與清單中該檔案的總和檢查碼相符。

- Windows：`certutil -hashfile Arroxy-win-x64-Setup.exe SHA256`
- macOS：`shasum -a 256 Arroxy-mac-arm64.dmg`
- Linux：`sha256sum Arroxy-linux-x64.AppImage`

想再多一層確認，可以把檔案上傳到 [VirusTotal](https://www.virustotal.com)。

</details>

## <a id="use"></a>🚀 使用方式

在應用程式中，把連結貼到「下載」的輸入框，再按 Enter。Arroxy 會在佇列中顯示這項下載，需要您決定時會詢問，完成後仍會留在佇列中，歸在結束的那一天。想尋找、播放或整理已有的內容，請開啟**媒體櫃**。

<p>
<img src="zh-Hant/downloads-dark.webp" alt="「下載」：貼上連結的輸入框、一份需要您選擇的播放清單、一份有 60 部影片且已完成 14 部的播放清單，另外還有兩項進行中和兩項排隊中的下載，「今天」下方則是已完成的下載">
</p>

<p>
<img src="zh-Hant/done-dark.webp" alt="「下載」中只顯示已完成的下載：今天的四項，其中一項開著選單，可以看到「在資料夾中顯示」">
</p>

<p>
<img src="zh-Hant/table-dark.webp" alt="以表格顯示的同一批下載：每項下載的狀態、大小、頻道和完成時間">
</p>

在終端機裡也能做同樣的事：Windows 上用 PowerShell 或命令提示字元，macOS 和 Linux 上用任何 shell 都可以。

| 命令 | 用途 |
| --- | --- |
| `arroxy add "<link>"` | 下載，並顯示進度直到完成 |
| `arroxy plan --look-up "<link>"` | 查看連結中的內容，不下載 |
| `arroxy task list` | 列出您的下載 |
| `arroxy library list` | 列出您有的內容：已完成的下載和您自己的資料夾 |
| `arroxy --help` | 顯示其他所有命令 |

請保留引號：許多連結含有 `&`，而這個符號在終端機裡有特殊意義。

Windows 安裝程式、Linux 安裝指令碼和 Homebrew cask 會加入 `arroxy` 命令；Mac 應用程式和 `tar.gz` 則在第一次啟動時加入。之後請開啟新的終端機視窗；在 Linux 上，如果仍然找不到此命令，請登出後再重新登入。免安裝版、Flatpak 和自行下載的 AppImage 不會加入此命令。

## <a id="agent"></a>🤖 交給您的 AI 代理程式

在 Windows、macOS 和 Linux 上，您的代理程式都能使用 Arroxy。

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
<kbd>+ 任何支援 MCP 的應用程式</kbd>
</p>

- **Claude Code**、**Codex** 或其他程式設計代理程式：把下面這行文字貼給它。它會自行新增 Arroxy，並告訴您是否需要重新啟動它；或者請您先安裝或更新 Arroxy。

  ```text
  連接到 Arroxy：執行 `arroxy agents prompt`，並依照它輸出的內容操作。如果找不到這個命令，請改試 `~/.local/bin/arroxy agents prompt`。如果兩者都不行，請告訴我，我需要從 arroxy.com 安裝或更新 Arroxy、開啟一次，然後重新啟動你。
  ```

  Flatpak 和您自行下載的 AppImage 不會新增 `arroxy` 命令，使用它們時，請改為在 Arroxy 的**代理程式**中按一下**複製提示詞**，再貼上複製的內容。
- **Claude Desktop**（Windows 和 macOS）、**VS Code**、**VSCodium**、**LM Studio**、**Grok Build** 或 **Kiro**：在 Arroxy 中開啟**代理程式**，按一下對應的按鈕。該應用程式會開啟，並在新增 Arroxy 前先徵求您的同意。

<p>
<img src="zh-Hant/agents-dark.webp" alt="「代理程式」畫面：Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio 和 Kiro 各有一個按鈕，另有「複製提示詞」，供 Claude Code、Codex 等程式設計代理程式使用">
</p>

接著用平常說話的方式告訴它要做什麼，例如：

- 「把這份播放清單裡最新的 10 個項目下載成 MP3：`<link>`」
- 「哪些下載失敗了？為什麼？現在可以下載的就再試一次。」
- 「先暫停所有下載，等我說可以再繼續。」
- 「把我的 Movies 資料夾加到媒體櫃，再告訴我素描課接下來該看哪個單元。」
- 「我的影片裡有哪幾部講到透視？在幾分幾秒？」

Arroxy 不必一直開著：收到代理程式的第一個請求就會啟動，不會開啟視窗（用 Flatpak 安裝的，請先開啟 Arroxy）。Windows 免安裝版無法連接，請改用安裝程式。刪除是獨立的步驟，這樣代理程式所在的應用程式每次都能先徵求您的同意。代理程式在變更 Arroxy 的連線方式（例如改為透過 Proxy 連線）之前，或讓 Arroxy 改用在您的電腦上找到的 yt-dlp、gallery-dl 或 FFmpeg 之前，也會先詢問您。

**手動新增**，適用於其他支援 MCP 的應用程式：請在應用程式的設定中，把以下內容加到 MCP 伺服器。出現 `you` 的地方，請填入您自己的使用者名稱。**代理程式**會顯示與您的安裝方式完全對應的設定項目。

在 **VSCodium** 中，請連接您使用的代理程式擴充功能，例如 Cline 或 Roo Code：每個擴充功能都有自己的 MCP 伺服器清單。請把[給 Claude Code 和 Codex 用的那行文字](#agent)貼給它，或把以下內容加到它的 MCP 設定中。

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

免安裝版每次啟動都會解壓縮到新的資料夾，因此沒有可用的設定項目，請改用安裝程式。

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

用安裝指令碼安裝的（如果 AppImage 是您自行下載的，請把下方程式碼區塊中的最後一個路徑換成該檔案的路徑）：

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

用 Flatpak 安裝的（請先開啟 Arroxy，再讓代理程式使用）：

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

使用 `tar.gz` 的（第一次啟動之後）：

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

<sub>頁面頂端圖片中的影片： <a href="https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0">Singularity © Blender Studio, CC BY-SA</a> · <a href="https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95">Spring © Blender Foundation, CC BY</a> · <a href="https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96">Cosmos Laundromat © Blender Foundation, CC BY</a></sub>

## <a id="privacy"></a>🔒 隱私權

Arroxy 沒有帳戶機制，您的下載、媒體櫃和其中的播放記錄、預設集和登入都保存在您自己的電腦上。它會傳送匿名的使用情況報告：在法律要求徵得同意的地方，會先詢問您；在其他地方，報告預設為開啟。您隨時都能關閉。報告內容包括 Arroxy 的版本、安裝方式和時間、您的系統和語言、各網站上下載成功的頻率、部分下載失敗的原因和您當時是否已登入該網站、網站如何回應、Arroxy 是否有網站所要求的內容，以及 Arroxy 工具的準備結果。報告也會說明使用情況，但只列出名稱：您使用過的功能和按鈕（包括命令列和 AI 代理應用程式）、您是否下載過影片、音訊、圖片或其他檔案（只對其他檔案回報具體類型，例如 ZIP 或 PDF，絕不包含檔案名稱）、您變更過的設定，以及 Arroxy 向您提出的請求（例如在 GitHub 上加星號或提供意見回饋）是否顯示過、您是否同意。報告絕不包含您的連結、檔案、登入資料或設定的值。我們的伺服器也會統計您所在的國家/地區。意見回饋只有在您按下「傳送」後才會送出，表單會完整顯示其中包含的內容；除非您關閉診斷資訊，否則其中也包括 Arroxy 記錄末尾的內容。加入任何連結前，表單都會先詢問您。如果您開啟 SponsorBlock，或對您已有的影片使用它，Arroxy 會向 SponsorBlock 的伺服器要求一小組 YouTube 影片的資訊，再自行從中挑出您的那部，因此該伺服器不會得知是哪一部；但它會收到您的 IP 位址。如果您開啟「歌詞」，或為某首歌曲取得歌詞，lrclib.net 會收到該歌曲的標題、演出者和長度，以及您的 IP 位址。

## <a id="help"></a>💬 說明與意見回饋

遇到問題，或缺少什麼功能嗎？可以使用應用程式側邊欄的**意見回饋**、[建立 issue](https://github.com/Arroxy/arroxy/issues)，或到 [Discord](https://discord.gg/ueGvXwQH8y) 發問。請說明您使用的系統，以及做了哪些操作。

贊助與否完全隨意，詳情請見 [DONATE.md](../../DONATE.md)。

## <a id="contributing"></a>🤝 參與貢獻

[CONTRIBUTING.md](../../CONTRIBUTING.md) 說明 Arroxy 的開發方式，以及每項變更都要遵守的規則。[GLOSSARY.md](../../GLOSSARY.md) 收錄 Arroxy 的用語，[DESIGN.md](../../DESIGN.md) 則說明畫面的設計。

## <a id="terms"></a>📜 使用條款

Arroxy 會下載您指定的內容。它用於下載您有權下載的內容：您自己的內容、任何人都可以複製的內容，以及內容擁有者、網站或法律允許您下載的內容。請不要將它用於其他用途，也不要分享或販售您無權分享或販售的內容。

您須為自己下載的內容及其使用方式負責，並遵守各網站的條款和您所在地的法律。您的指令碼和 AI 代理程式替您加入的下載也不例外。Arroxy 無法判斷您有權下載哪些內容。

Arroxy 是自由軟體，不提供擔保。在法律允許的範圍內，它的開發者不對您使用它的方式承擔責任。完整說明請見[授權條款](../../LICENSE)（AGPL 第 15 至 17 條）。

第一次在視窗中下載前，Arroxy 會簡要顯示這些內容，並請您按下**我已了解**；在您按下之前，您在視窗中加入的下載會等待。從 1.4.1 版開始，在終端機中、透過指令碼、在伺服器上或由 AI 代理程式加入的下載會立即開始，並會顯示一次簡短的說明，提醒您留意這些條款；在 1.4.0 版中，請先在執行 Arroxy 的環境中設定 `ARROXY_TERMS=understood`。在終端機中執行 `arroxy terms` 可以查看這些內容。

Arroxy 以 [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[gallery-dl](https://github.com/mikf/gallery-dl) 和 [FFmpeg](https://ffmpeg.org) 為基礎打造。Arroxy 參考了 [spotDL](https://github.com/spotDL/spotify-downloader) 的構想來比對清單中的名稱和影片，但沒有使用它的任何程式碼。

## <a id="licence"></a>⚖ 授權條款

[GNU AGPL v3 或更新版本](../../LICENSE)。

## <a id="star-history"></a>⭐ Star 歷史

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="Arroxy 在 GitHub 上的 Star 數折線圖，從第一天到今天">
  </picture>
</a>
