<!-- Translated from README.md at 130f3fd38927a2113f59fbe2653fc7b0194ed1d8. -->

<div align="center">

<img src="../../build/banners/ja-3cd5f51720.jpg" alt="Arroxy。リンクを貼るか、そのままブラウズ。手前の画面には貼り付けたリンクと「ダウンロード」ボタン、最大 8K の画質の選択肢。背後の「探索」にはチャンネルのページが開いている" width="1200">

# Arroxy

YouTube をはじめ数千のサイトに対応した、無料でオープンソースのダウンローダーです。ブラウザーを内蔵し、コマンドラインからも使えます。Windows、macOS、Linux 対応。

広告なし、アカウント登録なし、有料プランなし、利用制限なし。

**リンクを貼り付けるか、AI エージェントに頼むだけ：** Claude、Codex、VS Code、LM Studio などに対応しています。[1 分で接続する →](#agent)

[**↓ Arroxy をインストール**](#install) &nbsp;·&nbsp; [**ウェブサイト**](https://arroxy.com)

<p>
<a href="#agent"><img src="ja/way-ask-dark.webp" alt="AI エージェント対応：Claude、Codex、VS Code、LM Studio。映画 3 本のダウンロードを頼むメッセージと、Arroxy でのダウンロードが終わったあとのエージェントの返事" width="462"></a>
<a href="#use"><img src="ja/way-paste-dark.webp" alt="リンクを貼り付ける：動画のリンクを Arroxy に貼り付けたところ。1080p から 8K までの解像度が並び、それぞれのファイルサイズも表示されている" width="368"></a>
</p>

<p>
  <img src="https://img.shields.io/badge/AI%20エージェント対応-30363d?style=flat" alt="AI エージェント対応" height="22">
  <img src="https://img.shields.io/badge/ブラウザー内蔵-30363d?style=flat" alt="ブラウザー内蔵" height="22">
  <img src="https://img.shields.io/badge/自分のアカウントでログイン-30363d?style=flat" alt="自分のアカウントでログイン" height="22">
  <img src="https://img.shields.io/badge/最大%208K-30363d?style=flat" alt="最大 8K" height="22">
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <img src="https://img.shields.io/badge/Dolby%20音声-30363d?style=flat" alt="Dolby 音声" height="22">
  <img src="https://img.shields.io/badge/動画の一部だけ-30363d?style=flat" alt="動画の一部だけ" height="22">
  <img src="https://img.shields.io/badge/再生リストとチャンネル-30363d?style=flat" alt="再生リストとチャンネル" height="22">
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <img src="https://img.shields.io/badge/字幕-30363d?style=flat" alt="字幕" height="22">
  <img src="https://img.shields.io/badge/ライブラリとプレーヤー-30363d?style=flat" alt="ライブラリとプレーヤー" height="22">
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <img src="https://img.shields.io/badge/コマンドライン-30363d?style=flat" alt="コマンドライン" height="22">
  <img src="https://img.shields.io/badge/数千のサイト-30363d?style=flat" alt="数千のサイト" height="22">
</p>

**言語：** [Deutsch](README.de.md) · [English](../../README.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Nederlands](README.nl.md) · [Polski](README.pl.md) · [Português (Brasil)](README.pt.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [Русский](README.ru.md) · [Українська](README.uk.md) · [简体中文](README.zh.md) · [繁體中文](README.zh-Hant.md) · **日本語** · [한국어](README.ko.md)

[Windows での初回起動](#windows-first-launch) · [Linux での初回起動](#linux-first-launch) · [ダウンロードしたファイルの確認](#check)

[![リリース](https://img.shields.io/github/v/release/Arroxy/arroxy?label=リリース&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![ライセンス](https://img.shields.io/badge/ライセンス-AGPL--3.0--or--later-blue)](../../LICENSE) ![言語](https://img.shields.io/badge/言語-16-blue)

[![Discord コミュニティに参加](https://img.shields.io/badge/Discord%20コミュニティに参加-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/ueGvXwQH8y)
[![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/arroxy_app)

Arroxy が時間の節約に役立ったら、⭐ を付けていただけると、ほかの人にも見つけてもらいやすくなります。

</div>

動画も音楽もそれ以外も、[yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) と [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) の対応サイト一覧にあるすべてのサイトからダウンロードできます。リンクが直接つながっているファイルなら、どんなファイルでも保存できます。リンクを貼り付ければ適切なファイルが手に入り、アプリ内でサイトを見て回りながら、開いているページをダウンロードすることもできます。

## 目次

- [✨ できること](#features)
- [🧰 全機能](#everything)
- [📥 インストール](#install)
- [🚀 使い方](#use)
- [🤖 AI エージェントに頼む](#agent)
- [🔒 プライバシー](#privacy)
- [💬 ヘルプとフィードバック](#help)
- [🤝 開発への参加](#contributing)
- [📜 利用条件](#terms)
- [⚖ ライセンス](#licence)
- [⭐ スター数の推移](#star-history)

## <a id="features"></a>✨ できること

**リンクを貼り付ければ、ファイルが手に入ります。** 設定は Arroxy がほどよく選ぶので、普段のダウンロードで迷うことはありません。変えたいときは、どの項目も 1 クリックで開けます。

<p>
<img src="ja/paste-dark.webp" alt="貼り付けた 1 件のリンクと「ダウンロード」ボタン、プロファイル。横に最大 8K の画質の選択肢、下に進行中と完了済みのダウンロードが並んでいる">
</p>

<table>
<tr>
<td width="50%">
<h3>再生リストとチャンネル</h3>
<p>再生リストやチャンネルを丸ごと、または選んだ動画だけをダウンロードできます。一部に別のプロファイルを設定することもできます。</p>
<p><a href="#g-lists">再生リスト</a> →</p>
</td>
<td width="50%">
<img src="ja/tableList-dark.webp" alt="一部に別のプロファイルを設定した再生リスト。最初のレッスンは「4K動画」、2 本は「音声のみ」、残りは「1080p動画」">
</td>
</tr>
<tr>
<td width="50%">
<h3>8K までのあらゆる画質</h3>
<p>動画が提供する解像度をすべて、SDR・HDR の区別やファイルサイズとともに確認できます。画質はプロファイルに任せることも、自分で選ぶこともできます。</p>
<p><a href="#g-quality">品質</a> · <a href="#g-sound">音声</a> →</p>
</td>
<td width="50%">
<img src="ja/tableQuality-dark.webp" alt="ダウンロードする品質を選ぶ画面。サイトが提供するすべてのサイズが解像度とコーデック別、SDR と HDR 別に並び、プロファイルが選んだものに印が付いている">
</td>
</tr>
<tr>
<td width="50%">
<h3>音声も字幕も自由に</h3>
<p>音声の言語や、Dolby にするか通常の音声にするかを選べます。音声だけを MP3 で保存することもできます。字幕は、動画に用意されている言語から選べます。</p>
<p><a href="#g-sound">音声</a> · <a href="#g-extras">字幕</a> →</p>
</td>
<td width="50%">
<img src="ja/tableSound-dark.webp" alt="ダウンロードする音声と字幕を選ぶ画面。音声は 7 言語で英語がオリジナル、トラックごとにビットレートとサイズが表示され、字幕は人が作成したものが 12 言語ある">
</td>
</tr>
<tr>
<td width="50%">
<h3>アプリの中でブラウズ</h3>
<p>「探索」は内蔵ブラウザーです。ページを開き、そこにある動画などを 1 クリックでダウンロードできます。ダウンロードの一覧はページの横に表示されます。</p>
<p><a href="#g-explore">探索</a> →</p>
</td>
<td width="50%">
<img src="ja/tableExplore-dark.webp" alt="チャンネルの動画ページを開いた「探索」。アドレスの横に「ダウンロード」ボタンがあり、ページの横のパネルに「ダウンロード」画面が表示されている">
</td>
</tr>
<tr>
<td width="50%">
<h3>手元にあるものをまとめたライブラリ</h3>
<p>ダウンロードしたものも、前から持っていた動画や音楽のフォルダーも、1 か所に並びます。フィルターで探して Arroxy でそのまま再生し、止めたところから続けられます。</p>
<p><a href="#g-library">ライブラリ</a> · <a href="#g-player">プレーヤー</a> →</p>
</td>
<td width="50%">
<img src="ja/tableShelf-dark.webp" alt="「ライブラリ」画面。アルバム、映画、家族の動画、講座が画像で並び、その上に続きから再生できる講座と動画、横の列にフィルターがある">
</td>
</tr>
<tr>
<td width="50%">
<h3>講座とメモ</h3>
<p>番号付きのレッスンが入ったフォルダーは、セクション、PDF、視聴済みのレッスンがわかる講座として表示されます。動画のどの場面にもメモを書けます。メモは、自分のフォルダーの Markdown ファイルに保存されます。</p>
<p><a href="#g-courses">講座とメモ</a> →</p>
</td>
<td width="50%">
<img src="ja/tableCourse-dark.webp" alt="ライブラリで開いた絵の講座。レッスンが 3 つのセクションに分かれ、8 つのうち 4 つが視聴済み。画材リストの PDF と、続きのレッスンに進む「続ける」ボタンがある">
</td>
</tr>
<tr>
<td width="50%">
<h3>動画の一部だけ</h3>
<p>タイムラインでチャプターを選ぶか、開始と終了の時間を入力します。</p>
<p><a href="#g-extras">動画の一部と字幕</a> →</p>
</td>
<td width="50%">
<img src="ja/tablePart-dark.webp" alt="絵の講座の動画で、ダウンロードするパートを選ぶ画面。タイムラインとリストに並ぶチャプターから選ぶか、開始と終了の時間を入力する">
</td>
</tr>
<tr>
<td width="50%">
<h3>プロファイル</h3>
<p>動画か音声のみかを決め、品質、フォーマット、保存先などの好みをプロファイルに保存できます。ダウンロードごとに選ぶことも、リンクに応じた選択を Arroxy に任せることもできます。</p>
<p><a href="#g-profiles">プロファイル</a> →</p>
</td>
<td width="50%">
<img src="ja/tableProfiles-dark.webp" alt="「プロファイル」で開いた「1080p動画」。ダウンロードする内容、最高品質、字幕、フォルダーが上部に固定され、そのほかの設定はすべて下のセクションに分かれている">
</td>
</tr>
<tr>
<td width="50%">
<h3>メディアサーバーに合わせてファイルを整理</h3>
<p>「音楽」や「番組」など、ライブラリの種類を選ぶと、どのダウンロードも適切なフォルダーに、適切な名前で保存されます。</p>
<p><a href="#g-files">保存先</a> →</p>
</td>
<td width="50%">
<img src="ja/tableLibrary-dark.webp" alt="ライブラリの種類を「音楽」にした「音声のみ」プロファイルの保存先。アーティストのフォルダーの中にアルバムごとのフォルダーがあり、ファイル名はトラック番号で始まる">
</td>
</tr>
<tr>
<td width="50%">
<h3>ダウンロード後に加工</h3>
<p><strong>ダウンロード</strong>か<strong>ライブラリ</strong>で、ダウンロード済みの動画の<strong>…</strong>メニューを開くと、トリミング、音声の抽出、変換ができます。</p>
<p><a href="#g-finished">完了したダウンロード</a> →</p>
</td>
<td width="50%">
<img src="ja/fileConvert-dark.webp" alt="完了した動画の「変換」画面。動画コーデックに H.265 が選ばれ、コピーは元のファイルと同じ場所に保存され、元のファイルはそのまま残るという説明がある">
</td>
</tr>
<tr>
<td width="50%">
<h3>どのアプリからでもダウンロード</h3>
<p>リンクをコピーして Ctrl+Shift+D（Mac では ⇧⌘D）を押すと、Arroxy がウィンドウを開かずにダウンロードします。</p>
<p><a href="#g-daily">毎日の使い勝手</a> →</p>
</td>
<td width="50%">
<img src="ja/tableHotkey-dark.webp" alt="ダウンロード用ショートカット（Windows と Linux では Ctrl+Shift+D、macOS では Shift+Cmd+D）。下の「ダウンロード」画面に、このキー操作で開始した項目が表示されている">
</td>
</tr>
<tr>
<td width="50%">
<h3>AI エージェントに頼む</h3>
<p>Claude や Codex などのエージェントに普段の言葉で頼めば、Arroxy でダウンロードし、ファイルが保存されるまで進み具合を確認してくれます。</p>
<p><a href="#agent">1 分で接続する</a> →</p>
</td>
<td width="50%">
<img src="ja/agents-dark.webp" alt="「エージェント」画面。Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio、Kiro のボタンが 1 つずつあり、Claude Code や Codex などのコーディングエージェント用に「プロンプトをコピー」がある">
</td>
</tr>
<tr>
<td width="50%">
<h3>見た目を自分好みに</h3>
<p>オーロラが広がる Aurora など、8 種類のテーマから昼用と夜用を 1 つずつ選べます。どのテーマにもガラス効果を加えられ、アクセントカラーとフォントも変更できます。</p>
<p><a href="#g-settings">設定</a> →</p>
</td>
<td width="50%">
<img src="ja/themes.webp" alt="7 種類のテーマで表示した「ダウンロード」画面。Aurora はダークとライトの両方、ほかの 6 種類はそれぞれ半分ずつダークとライトで表示">
</td>
</tr>
</table>

ほかにも：

- **一度ログインすれば**、非公開動画など、自分のアカウントで見られるものをダウンロードできます。ログインは、普段使っているブラウザー、Cookie ファイル、「探索」のいずれかから取得できます。大量にダウンロードするアカウントは、サイトによって制限または停止されることがあります。
- **どんなファイルも保存できます。** ディスクイメージ、アプリ、アーカイブ、ドキュメントに直接つながるリンクを貼り付けると、Arroxy がファイル名も中身もそのまま保存します。途中でリンクが使えなくなっても、ダウンロード済みの部分は残ります。同じファイルの新しいリンクを指定すれば、続きからダウンロードします。サイトがダウンロードの再開に対応していない場合は、新しいリンクで最初からダウンロードします。
- **話されていた言葉を探せます。** **文字起こし** で動画の中の言葉を検索し、動画の横でテキストを読めます。
- **主導権はいつもあなたに。** ダウンロードは一時停止、再開、再試行できます。あなたの判断が必要なときは、質問を表示して回答を待ちます。
- **コマンドラインからも使えます。** スクリプトや AI エージェントのターミナルからでも、アプリと同じダウンロードと同じ設定項目を扱えます。

## <a id="everything"></a>🧰 全機能

<details open>
<summary><strong><a id="g-daily"></a>⚡ 毎日の使い勝手</strong></summary>

- **どのアプリからでもダウンロード。** リンクをコピーして Ctrl+Shift+D（Mac では ⇧⌘D）を押すと、ウィンドウを開かずにダウンロードします。キーは変更できます。こうしたショートカットを使えないデスクトップ環境では、リンクを Arroxy に貼り付けてください。

  <p>
  <img src="ja/hotkey-dark.webp" alt="ダウンロード用ショートカット（Windows と Linux では Ctrl+Shift+D、macOS では Shift+Cmd+D）と、それで始まった「ダウンロード」画面のダウンロード">
  </p>

- **コピーしたリンクが入力済みに。** ほかのアプリでコピーしたリンクは、新しいダウンロードの入力欄に入り、すぐに解析できます。不要なら「元に戻す」で取り消せます。
- **どこにでも貼り付け。** ウィンドウのどこででも Ctrl+V（Mac では ⌘V）で貼り付けられます。**複数のリンク** には、どんなテキストでも貼り付けられ、`.txt`、`.csv`、`.html` やブックマークのファイルもドロップできます。リンクはサイトごとにまとめられるので、不要なもののチェックを外すだけです。
- **ウィンドウを閉じても続きます。** 通知領域（Mac ではメニューバー）があるデスクトップでは、そこで動き続けます。ログイン時に自動で開くこともできます。
- **終了してもアップデートしても、何も失われません。** ダウンロードは一時停止し、次に起動したときに続きから再開します。
- **通知**：ダウンロードで操作が必要になるとお知らせします。

</details>

<details open>
<summary><strong><a id="g-quality"></a>🎞 品質とフォーマット</strong></summary>

- 最大 8K、最高のフレームレートに対応し、好みに応じて HDR も選べます。
- **品質を選択**：動画が提供するすべてのサイズを、解像度とコーデック別、SDR と HDR 別に表示し、プロファイルが選んだものに印を付けます。**この選択の理由は？** を開くと、その決め手がわかります。

  <p>
  <img src="ja/quality-dark.webp" alt="ダウンロードする品質を選ぶ画面。サイトが提供するすべてのサイズが解像度とコーデック別、SDR と HDR 別に並び、プロファイルが選んだものに印が付いている">
  </p>

- MP4、MKV、WebM に対応。サイトがそのコーデックを提供していれば、変換はしません。
- **サイトにないコーデックでも手に入ります**：AV1、VP9、H.264、H.265 から選んで **サイトにない場合は変換** をオンにすると、ダウンロード後に Arroxy が H.264、H.265、AV1 のいずれかに変換します。可能ならグラフィックカードを使います。テレビ向けと共有用のプロファイルでは、最初からオンになっています。

  **動画 1 本だけ**（「先に選択」）：コーデックを選んで「変換」にチェックを入れると、サイトにそのコーデックがないサイズには、どのコーデックから変換するかが表示されます。

  <p>
  <img src="ja/convert-dark.webp" alt="動画 1 本の選択画面。コーデックは H.265 で、「サイトにない場合は H.265 に変換」にチェックが入っている。どのサイズも H.265 のファイルになり、カードに「AV1 から変換」「VP9 から変換」などと表示されている">
  </p>

  <details>
  <summary><strong>プロファイルか「設定」で、一度決めておくだけ</strong></summary>

  **プロファイル**：そのプロファイルを使うすべてのダウンロードに適用されます。

  <p>
  <img src="ja/codec-dark.webp" alt="「1080p動画」プロファイルの映像の設定項目。動画コーデックは H.265、「サイトにない場合は変換」はオンで、変換の品質と速度も選べる">
  </p>

  **設定 › 動画と音声**：プロファイルに別の指定がない限り、すべてのダウンロードに適用されます。

  <p>
  <img src="ja/encoding-dark.webp" alt="「設定」の「動画と音声」にある、すべてのダウンロード向けの映像の設定項目。動画コーデックは H.265、「サイトにない場合は変換」はオンで、変換の品質と速度も選べる">
  </p>

  </details>
- **フレームレートの上限を指定**：サイトに上限より高いものしかない場合、Arroxy で上限まで下げられます。新しいダウンロードにも、完了したものにも使えます。
- 変換の品質と速度はわかりやすい言葉で選べます。処理にはプロセッサーかグラフィックカード（NVIDIA、Intel、AMD、Apple）を使います。
- AI アップスケール、ビットレート強化、破損、透かしありなど、フォーマットの実態を表示します。AI アップスケールのものは、ほかに使えるものがあれば選びません。
- ログインすればより良い品質や元のファイルが手に入る場合は、お知らせします。

</details>

<details>
<summary><strong><a id="g-sound"></a>🔊 音声</strong></summary>

- **音声のみ** を MP3、M4A、Opus、FLAC、WAV、またはサイトが提供する形式のまま保存できます。品質は「最高」「最小ファイルサイズ」「ロスレス」から選べます。
- 動画に Dolby やサラウンドのトラックがあれば、それも選べます。

  <p>
  <img src="ja/sound-dark.webp" alt="ダウンロードする音声と字幕を選ぶ画面。音声は 7 言語で英語がオリジナル、トラックごとにビットレートとサイズが表示され、字幕は人が作成したものが 12 言語ある">
  </p>

  <p>
  <img src="ja/dolby-dark.webp" alt="コンサート動画の音声を選ぶ画面。Opus、AAC、Dolby Digital Plus、Dolby Digital のトラックが並んでいる">
  </p>

- **複数の言語の音声を 1 つのファイルに**、それぞれ別のトラックとして保存できます。既定ではあなたの言語、なければオリジナルの音声を選びます。AI 吹き替えと音声解説のトラックは、指定しない限り選びません。
- **一定音量**（音量差を抑えたサイト側のバージョン）と **音量の均一化** に対応しています。
- 音楽とポッドキャストのカバー画像は正方形にします。
- **プレーヤーに合わせた曲のタグ**：曲がアルバムごとにまとまり、サイトに記載があれば、日付は曲のリリース日になります。アーティスト本人のチャンネルにあるミュージックビデオは、タイトルを曲名だけにできます。

</details>

<details>
<summary><strong><a id="g-extras"></a>📝 字幕と追加オプション</strong></summary>

- 字幕は SRT、WebVTT、ASS、LRC で保存できます。人が作成したものも自動生成も、動画にあるどの言語でも選べ、特定のトラックだけにチェックを入れることもできます。
- **字幕の保存方法**：動画の中、別ファイル（動画と同じ場所か字幕用フォルダー）、またはその両方から選べます。**「文字起こし」にのみ保存** を選ぶと、字幕のテキストだけを保存し、**文字起こし** タブで読んだり、**文字起こし** ページで検索したりできます。**字幕のみ** なら字幕だけをダウンロードします。
- **字幕を取得**：すでに持っている動画の字幕を取得できます。言語を選ぶと、動画をもう一度ダウンロードすることなく、Arroxy が字幕ファイルを動画と同じ場所に保存するか、動画に埋め込むか、テキストだけを読めるように保存します。
- **字幕をオンにして再生**：ほとんどのプレーヤーで、動画に埋め込まれた最初の言語の字幕が自動的に表示されます。
- **SponsorBlock**：スポンサー部分やイントロなどを、そのまま残すか、チャプターとして印を付けるか、カットするかを選べます。
- 動画の一部だけ：タイムラインでチャプターを選ぶか、時間を入力します。カット位置は、最も近いキーフレームか、指定どおりの正確な時間です。

  <p>
  <img src="ja/part-dark.webp" alt="絵の講座の動画で、ダウンロードするパートを選ぶ画面。タイムラインとリストに並ぶチャプターから選ぶか、開始と終了の時間を入力する">
  </p>

- タグ、チャプター、カバー画像をファイルに書き込みます。必要なら、サムネイルと説明を別のファイルとしても保存します。
- **歌詞**：オンにすると、ダウンロードする曲の歌詞を取得します。曲のあるサイトに歌詞があればそこから取得し、なければ [lrclib.net](https://lrclib.net) で探します。歌詞は曲のタグに書き込み、曲と同じ場所に `.lrc` ファイルとしても保存します。すでに持っている曲には、**lrclib.net から歌詞を取得** で歌詞を追加できます。
- リストのダウンロードには、再生リストファイル（`.m3u`）を添えられます。
- **動画で話されている内容を文字で読む**：完了した動画や音声のダウンロードには **文字起こし** タブがあります。**文字起こしを取得** を押すと、動画をもう一度ダウンロードすることなく、サイトの字幕のテキストが時刻付きで Arroxy に保存されます。言葉を検索したり、コピーしたり、テキストや字幕として保存したりできます。AI エージェントもこのテキストを読めます。
- **文字起こし** は専用のページです。ダウンロードしたものや、自分のフォルダーにある字幕で話されている内容を、名前や説明も含めてすべて検索できます。動画を開くと、その横でテキストを読めます。行を押すと、そこから再生したり、コピーしたり、メモに保存したりできます。**エクスポート** でテキスト全体をコピーまたは保存できます。
- **チャプターごとに分割**：チャプターを番号付きの個別のファイルにできます。分割前のファイルも残せます。

</details>

<details open>
<summary><strong><a id="g-lists"></a>📋 再生リスト、チャンネル、リスト</strong></summary>

- 再生リスト、チャンネル（動画、Shorts、過去のライブ配信、ポッドキャスト、再生リスト）、アルバム、ミックスリスト、高く評価した動画、後で見る、検索結果、番組、フィード、ギャラリー、投稿に対応しています。
- YouTube Music のポッドキャストのページや、チャンネルの「ポッドキャスト」タブからは、番組ごとに別のフォルダーにダウンロードされます。
- チャンネルの再生リストやアーティストのアルバムのように、リストの中にリストがある場合は、その中身までたどります。
- **リストに含まれる動画**のリンクでは、その動画だけか、リスト全体かを確認します。
- ダウンロードする件数、対象、順番を指定できます。自分でチェックを入れて、一部に別のプロファイルを設定することもできます。

  <p>
  <img src="ja/list-dark.webp" alt="再生リストのどの動画をダウンロードするかを選ぶ画面。5 本のレッスンがチェック済みで、すべてに同じプロファイルが選ばれ、「動画 5 件をダウンロード」ボタンが表示されている">
  </p>

  <p>
  <img src="ja/perItem-dark.webp" alt="同じ再生リストで、一部に別のプロファイルを設定した画面。最初のレッスンは「4K動画」、2 本は「音声のみ」、残りは「1080p動画」">
  </p>

- **リストの絞り込み**：日付の範囲、長さ、言語で絞り込んだり、ライブ配信を除外したり、逆にライブ配信だけにしたり、まだ持っていないものを先頭から指定した数だけ取ったりできます。

  <p>
  <img src="ja/filters-dark.webp" alt="再生リストの質問で、リストの設定項目を開いた画面。長さ、日付、再生回数、チャンネルのタブ、保持するパート">
  </p>
- **ダウンロード** の横に、各動画がどの品質と形式で保存されるかが「最大 1080p、MP4」のように表示されます。
- **YouTube のタイトルをお使いの言語で**：再生リスト、チャンネル、検索結果から選ぶとき、アップロード者が用意したタイトルを、Arroxy の表示言語か、「設定」で選んだ別の言語で見られます。ファイル名は元のタイトルのままです。
- すでに持っているものは、もう一度ダウンロードしません。ライブラリに追加したフォルダーのファイルも、タグに動画のリンクが入っていれば、持っているものとして扱います。
- 長いリストは少しずつ読み込みます。続きは **さらに読み込み** か **すべて読み込み** で表示できます。非常に多くのダウンロードを始める前には確認します。

</details>

<details>
<summary><strong><a id="g-explore"></a>🧭 探索</strong></summary>

- YouTube でもほかのサイトでも Arroxy の中で開き、表示中の動画、リスト、チャンネルを自分のプロファイルでダウンロードできます。**ダウンロード** の横の矢印で別のプロファイルを選べます。

  <p>
  <img src="ja/explore-dark.webp" alt="チャンネルの動画ページを開いた「探索」。アドレスの横に「ダウンロード」ボタンがあり、ページの横のパネルに「ダウンロード」画面が表示されている">
  </p>

- ページ上のリンクは、右クリックでダウンロードできます。
- ダウンロードをパネルに表示できます。パネルの位置は、ページの右横か左横、またはページの上に重ねる形から選べます。
- アドレスバーでは、ウェブアドレスを開くことも、好きな検索エンジンで検索することもできます。
- ツールバーから、ページを 25% から 500% までズームできます。
- 「探索」の Cookie をサイトごとに確認し、削除できます。
- **広告をブロック**：ページ上の広告を 1 クリックでブロックします（最初はオフ）。
- ページ側のダウンロードも Arroxy が受け取り、あなたのフォルダーに保存します。接続には Arroxy の設定が使われます。
- スタートページには、よくダウンロードするサイトが並びます。

</details>

<details open>
<summary><strong>🌐 サイト</strong></summary>

- [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) と [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) の一覧にある数千のサイトに対応しています。YouTube、Bandcamp、Bluesky、DeviantArt、Facebook、Imgur、Instagram、Pixiv、Reddit、SoundCloud、TikTok、Tumblr、Vimeo、X には、それぞれ専用の処理があります。
- **動画と音声だけでなく、画像と投稿も。** yt-dlp に gallery-dl が加わり、画像サイト、ギャラリー、SNS の投稿もダウンロードできます。一方のダウンローダーで読み取れないリンクは、もう一方で試します。
- **ログインをサイトごとに設定**：ログインの取得元（ブラウザーのプロファイル、Cookie ファイル、「探索」）と、使うタイミング（必要な場合のみ、より良いファイルにも使用、すべてのダウンロード）を選べます。

  <p>
  <img src="ja/sites-dark.webp" alt="3 つのサイトを設定した「サイト」画面。YouTube は「探索」からのログインをより良いファイルにも使用し、Instagram には「画像」、TikTok には「共有用」のプロファイルを設定している">
  </p>
- **Facebook の投稿の画像**：すべてまとめて、または写真のリンクから 1 枚だけダウンロードできます。アルバム全体やプロフィール全体には、まだ対応していません。
- ウェブページに埋め込まれた動画も、そのページのリンクを貼り付ければダウンロードできます。
- リンクから追跡用の部分を取り除きます。
- サイトに拒否されたときは、国による制限、コピー保護、年齢確認、メンバー限定、削除済みなど、理由をわかりやすい言葉で伝えます。

</details>

<details>
<summary><strong><a id="g-profiles"></a>🎛 プロファイル</strong></summary>

- 組み込みのプロファイルは、動画用（最高品質、4K から 480p まで、ファイルが小さくなる AV1）、テレビ向け、共有用、音声のみ、字幕のみ、文字起こし、画像、ドキュメント、「すべて」です。

  <p>
  <img src="ja/profiles-dark.webp" alt="リンク追加欄のプロファイル選択。動画用、テレビ向け、音声・字幕・画像のみのプロファイルが、列に分かれて並んでいる">
  </p>

- **リンクごとに合ったプロファイル**：音楽とポッドキャストは音声として、画像は画像として保存します。サイトには自分で割り当てたプロファイルを、それ以外のリンクにはいつものプロファイルを使います。どのリンクに何を使うかは **設定 › リンクごとのプロファイル** に一覧で表示され、変更できます。1.3 より前の Arroxy を使っていた場合は、そこでこの機能をオンにしてください。
- 自分のプロファイルを作り、グループに分け、アイコンを付けられます。複製もでき、組み込みのプロファイルは非表示にしたりリセットしたりできます。

  <p>
  <img src="ja/editor-dark.webp" alt="「プロファイル」で開いた「1080p動画」。ダウンロードする内容、最高品質、字幕、フォルダーが上部に固定され、そのほかの設定はすべて下のセクションに分かれている">
  </p>

- プロファイルの下にある **今回だけ** を使えば、プロファイルはそのままで、今追加するものの設定だけを変えられます。
- プロファイルで決めていない項目には **あなたの既定値** が使われます。どの項目も **毎回確認する** にできます。
- よく変更するいくつかの項目が先に並び、自分で選んだ項目もピン留めできます。ほかの項目は、入力ミスがあっても検索で見つかります。
- どの設定項目にも、値がどこから来たかが表示されます。自動、あなたの既定値、プロファイル、このダウンロードのいずれかです。
- ダウンロードの設定項目を変更したら、その内容でプロファイルを更新したり、新しいプロファイルとして保存したりできます。
- プロファイルを編集しても、キューにあるダウンロードは追加時の設定のままです。

</details>

<details open>
<summary><strong><a id="g-files"></a>📁 保存先</strong></summary>

- **メディアサーバーに合わせてファイルを整理**：ライブラリの種類（音楽、ポッドキャスト、番組、映画、講座、チャンネルなど）を選ぶと、ダウンロードごとに専用のフォルダーが作られ、`Artist/Album/03 Title` のような種類に合った名前が付きます。必要なら `.nfo` 情報ファイルとカバー画像も保存します。ライブラリの種類で決まるのは、ディスク上の保存先だけです。**ライブラリ** ページには、どの種類のファイルも表示されます。

  <p>
  <img src="ja/library-dark.webp" alt="ライブラリの種類を「音楽」にした「音声のみ」プロファイルの保存先。アーティストのフォルダーの中にアルバムごとのフォルダーがあり、ファイル名はトラック番号と曲名で、例として An artist/An album/03 A track が表示されている">
  </p>
- ダウンロードの種類ごとにフォルダーを分けることも、1 つにまとめることもできます。
- ファイル名は、タイトル、投稿者、日付、解像度、リストのタイトル、リスト内の位置、番組、シーズン、エピソードなどを組み合わせて自由に決められます。チャンネル、アルバム、番組ごとのフォルダーも作れます。1 つのファイルだけなら、**先に選択** で自分で名前を付けることもできます。
- 同じ名前のファイルがあれば別の名前を付け、長すぎる名前は収まる長さに縮めます。
- 保存先のドライブが未接続や満杯のときは、失敗にせず、使えるようになるまで待ちます。

</details>

<details>
<summary><strong>⏯ ダウンロードと操作</strong></summary>

- 一時停止、再開、今すぐ開始、順番待ちに戻す、再試行、キャンセルができます。すべてのダウンロードをまとめて一時停止することもできます。
- **数千件のリンクやダウンロードも一度に**：貼り付け、選択、一時停止、再開、削除をすばやく行えます。残りを読み込んでいる間も、最初のほうのダウンロードがウィンドウに表示されます。
- **すべてを 1 つのリストに**：進行中のもの、対応が必要なもの、完了したもの（日付ごと）が、すべて **ダウンロード** に並びます。
- ダウンロードを検索したり、「すべて」「要対応」「進行中」「完了済み」「キャンセル済み」で表示を切り替えたりできます。サイト、種類、終了日で絞り込むこともできます。
- カードのほか、幅の広いウィンドウではテーブルでも表示できます。テーブルでは、表示する列を選び、列の移動や幅の変更、名前、状態、進行状況、サイズ、品質、チャンネル、サイト、フォルダー、日付での並べ替えができます。
- 3 つ目の表示、**順番待ち**：各サイトで次にどのダウンロードの順番が来るかと、待っている理由がわかります。サイトが Arroxy を拒否したときは、1 件のダウンロードが代表して再試行します。
- 複数のダウンロードを選択してまとめて操作できます。たとえば、まだ始まっていないもののフォルダーを変更できます。
- ダウンロードを右クリックするとメニューが開きます。複数を選択して右クリックすると、まとめてできる操作が表示されます。
- 開始せずに追加だけしておくこともできます。
- 夜間など、指定した時刻にダウンロードを開始し、完了したらコンピューターをスリープさせることができます。
- **すべてのダウンロードを合わせた 1 つの速度の上限**：1 件だけなら上限いっぱいまで使えます。新しい上限は、実行中のダウンロードにも、最初からやり直すことなく数秒で反映されます。一部のストリームや、手持ちの yt-dlp や gallery-dl では、上限が守られないことがあります。
- 1 件のダウンロードまたは再生リスト全体に、速度の上限を個別に設定できます。
- ダウンロードごとの詳細には、ファイル、設定項目（待機中は変更可能）、ステップが表示されます。
- サイトが提供していれば、ダウンロードが始まる前に正確なサイズをテーブルで確認できます。
- 残り時間を、ダウンロードごとにも、全体でも確認できます。
- 待っているときは、必ず理由を表示します。ダウンロード枠の空き、接続、満杯または未接続のドライブ、アクセスを減らしてほしいというサイトの要求、ログインなどです。
- **待って、自動で続けるダウンロード**：接続が戻ったときや、未公開の動画が公開されたときに、自動で続きを始めます。
- **サイトに接続できないときは**：サイトから応答がなく、コンピューターでプロキシアプリが動作している場合、Arroxy がダウンロードの画面でそのプロキシの使用を提案します。1 回クリックするとプロキシ経由でサイトへの接続を試し、サイトから応答があったときだけ切り替えます。
- 自動で再試行し、回を重ねるごとに待ち時間を延ばします。同じ失敗が 1 日続くと停止し、同じサイトのほかのダウンロードが成功している場合は、より早く停止します。どのくらい再試行を続けるかは選べます。
- 同じ理由で止まったダウンロードは 1 行にまとまり、ボタン 1 つでまとめて対処できます。失敗したものは 1 クリックで再試行できます。
- 失敗したダウンロードの **問題を報告** を押すと、そのダウンロードが指定された状態でフィードバックのフォームが開きます。アカウントは不要です。
- **同時ダウンロード数**、**同時に解析するリンク数**、**同時変換数** を設定できます。**サイトごとの上限** では、同時ダウンロードの件数、リンクの間隔、1 時間あたりのリンク数をサイト別に設定できます。

</details>

<details>
<summary><strong><a id="g-finished"></a>✅ 完了したダウンロード</strong></summary>

- 完了後も **ダウンロード** に残り、終了した日ごとにまとまります。ファイルは[ライブラリ](#g-library)にも表示されます。
- 今日、過去 7 日間、過去 30 日間の分を表示したり、新しい順、古い順、サイズの大きい順、名前順に並べ替えたりできます。
- フォルダーで表示、ファイルを開く、パスやリンクのコピー、サイトで開く、もう一度ダウンロード、ファイルをゴミ箱に移動、といった操作ができます。
- **ダウンロードしたファイルをあとから加工できます。** **ダウンロード** や **ライブラリ** にあるダウンロード済みの動画や曲の **…** メニューには **トリミング**、**音声を抽出**、**変換**（動画を H.264、H.265、AV1 に変換）があり、どれも元のファイルと同じフォルダーにコピーを作成します。**ダウンロード** ではほかにも、音量の均一化、コンテナーの変更（MKV から MP4 など）、YouTube 動画のスポンサー部分のカットができます。この 3 つはファイルそのものを変更し、変更前のファイルはゴミ箱に移動します。

  ターミナルでは、`arroxy result list` でファイルの一覧を表示できます。次のコマンドは、そのうちの 1 つから 1 分間だけを切り出したコピーを作成します：`arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`

  <p>
  <img src="ja/fileMenu-dark.webp" alt="完了した動画のメニュー。「トリミング」「音声を抽出」「変換」があり、「このファイルを変更」の下に「音量」「コンテナーを変更」「埋め込み」「SponsorBlock」が並んでいる">
  </p>

  <p>
  <img src="ja/fileConvert-dark.webp" alt="完了した動画の「変換」画面。動画コーデックに H.265 が選ばれ、コピーは元のファイルと同じ場所に保存され、元のファイルはそのまま残るという説明がある">
  </p>

- 完了したダウンロードを 5 秒後にリストから自動で消すこともできます。ファイルは、ディスクにもライブラリにも残ります。

</details>

<details open>
<summary><strong><a id="g-library"></a>📚 ライブラリ</strong></summary>

- **ダウンロードしたものがすべて 1 か所に。** **ダウンロード** から消えた後も、ずっと残ります。動画、曲、ドキュメントは 1 つずつ、再生リスト、アルバム、チャンネルはそれぞれ 1 つにまとめて表示され、中に何があり、何が足りないかもわかります。残りはボタン 1 つでダウンロードできます。
- 画像でもテーブルでも表示できます。種類、サイト、時期、自分のフォルダー、文字起こしの有無で絞り込めます。タイトル、アーティスト、ファイルで検索できます。
- **手持ちのフォルダーも追加できます。** フィルターの **自分のフォルダー** で動画や音楽のフォルダーを追加すると、中のファイルがダウンロードしたものと一緒に並びます。Arroxy がフォルダーの中身を変更することはありません。中のファイルが変わったら、**同期** を押してください。
- **それぞれの詳細**：プレーヤー、ファイル、元になったダウンロードとチャンネル、入っている再生リスト、そこから作成したものを確認できます。
- **ライブラリから外す** を選ぶと、ファイルを残したまま、戻すまでライブラリに表示されなくなります。**ゴミ箱に移動** は、移動するものと残るものを先に示します。自分のフォルダーにあるファイルは必ず残ります。

</details>

<details open>
<summary><strong><a id="g-player"></a>▶ プレーヤー</strong></summary>

- **動画も音楽も Arroxy で再生**でき、止めたところから続きます。途中まで見たり聞いたりしたものは、ライブラリの一番上に表示されます。お使いのプレーヤーで再生したい場合は、「設定」の **ライブラリでの再生方法** で変更できます。
- 速度は 0.5 倍から 4 倍まで。**無音部分をスキップ** をオンにすると、静かな部分を 4 倍速で再生します。どちらの設定も、再生リストや講座ごとに記憶されます。
- 字幕は、サイズと上下の位置、暗い背景の有無、表示のタイミングを好みに合わせられます。動画に複数の言語の字幕があれば、2 つの言語を同時に表示できます。

  <p>
  <img src="ja/player-dark.webp" alt="Arroxy のプレーヤーで絵のレッスンを 1.5 倍速で再生しているところ。英語とスペイン語の字幕が表示され、開いた設定に「無音部分をスキップ」と、字幕のサイズ、上下の位置、背景、タイミング、2 つ目の言語が並んでいる">
  </p>

- 全画面で再生できます。Arroxy でほかの操作をしている間は、ページに重ねた小さなウィンドウで見たり、画面下のバーで音声だけを聞いたりできます。
- 再生リスト、アルバム、講座の 1 つが終わると、次が始まります。次が動画の場合は、始まるまでの数秒間にキャンセルできます。
- AVI など、Arroxy で再生できないフォーマットもあります。その場合は、ボタン 1 つでお使いのプレーヤーで開けます。

</details>

<details open>
<summary><strong><a id="g-courses"></a>🎓 講座とメモ</strong></summary>

- **フォルダーを講座として表示**：追加したフォルダーの中に、番号付きの動画が入ったフォルダーがあれば、Arroxy はそれを講座、その中のフォルダーをセクションとして扱います。判定が違っていたら、どのフォルダーも、講座にしたり講座から外したりできます。
- **どこまで見たかがわかります。** レッスンごとにも、講座全体でも確認できます。**続ける** を押すと、次のレッスンに進みます。レッスンは、自分で再生済みや未再生にすることもできます。
- **レッスンに付属するファイル**：PDF、ドキュメント、アーカイブなどが、対応するレッスン、セクション、講座と一緒に表示されます。PDF は Arroxy で開き、拡大、縮小、検索ができます。ほかのファイルは、それぞれのアプリで開きます。
- **その場面にメモ**：動画の再生中に **メモ** を押して書き込みます。必要なら、その場面の画像も付けられます。メモは動画の下に並び、押すとその場面に移動します。

  <p>
  <img src="ja/note-dark.webp" alt="5:12 で止めた絵のレッスンの下にメモを書いているところ。「この場面の画像も保存」にチェックが入り、メモの上にレッスンの PDF が表示されている">
  </p>

- **メモは自分のもの**：Obsidian の保管庫など、選んだフォルダーに、動画ごとに 1 つの Markdown ファイルが作られます。Arroxy はその末尾に追記するだけです。ファイルを自分で編集すると、その内容が Arroxy にも表示されます。

</details>

<details>
<summary><strong>⌨ コマンドライン</strong></summary>

- リンクの追加だけでなく、ダウンロード、設定、プロファイル、ログインのすべてを扱えます。
- **ライブラリも使えます。** `arroxy library list` で手元にあるものを、`--go-on` を付けると続きから再生できるものを表示します。`arroxy folder add ~/Movies` で自分のフォルダーを追加します。
- `arroxy result list --text "<words>"` で、ダウンロードしたものの中からその言葉が話されている箇所を探せます。`arroxy library note <id> --at 1:23 --text "<your note>"` で、その場面のメモを、メモの保存先フォルダーに書き込めます。
- `--from` でファイルやパイプからリンクを読み込み、`--json` でスクリプト向けに出力します。
- アプリと同じ質問に、ターミナルで同じように回答できます。ヘルプは Arroxy が起動していなくても表示でき、起動方法も案内します。

</details>

<details open>
<summary><strong><a id="g-settings"></a>⚙ 設定とアップデート</strong></summary>

- 接続方法は、このコンピューターと同じ、直接接続、プロキシ経由（HTTP、HTTPS、SOCKS5）から選べます。
- **見た目を自分好みにできます。** テーマは 8 種類。昼用と夜用に 1 つずつ選べて、アクセントカラー、コントラスト、フォント、文字サイズも好みに合わせられます。Aurora は、ダークでは夜空のオーロラ、ライトでは陽光あふれる海になります。どのテーマもガラス風にできます。
- 16 言語に対応し、指定しなければシステムの言語に従います。表示モードは「ライト」「ダーク」「システムに合わせる」から選べて、文字とコントロールのサイズも変えられます。

  <p>
  <img src="ja/themes.webp" alt="7 種類のテーマで表示した「ダウンロード」画面。Aurora はダークとライトの両方、ほかの 6 種類はそれぞれ半分ずつダークとライトで表示">
  </p>

- 設定を検索でき、このデバイスの設定を Arroxy の初期状態に戻すこともできます。
- **Arroxy をリセット** では、選択した項目（設定、自分のプロファイル、ログイン情報、ダウンロードリスト）を消去できます。ダウンロードしたファイルは残ります。
- **ログのページ**：何が失敗したか、Arroxy が何を待っていたか、どのツールをセットアップしたかがわかります。ログの行は、そのまま投稿できます。サイト名は記録されますが、タイトルやリンクは記録されません。
- Arroxy は自身の新しいバージョンを 1 時間ごとに確認します。「設定」の **アップデートとツール** を開いたときは、すぐに確認します。
- アップデートの前と後に、見逃したリリースの分も含めて変更点を表示します。ツールは Arroxy 本体の更新を待たずにアップデートされ、そのつど Arroxy の署名で検証されます。
- **自分のツールを使用**：Arroxy が用意するものの代わりに、手持ちの yt-dlp、gallery-dl、FFmpeg を使えます。

  <p>
  <img src="ja/tools-dark.webp" alt="「Arroxy が使用するツール」の画面。yt-dlp、gallery-dl、FFmpeg のそれぞれに「ご自身のファイルを使用」があり、独自の Tumblr キーの入力欄もある">
  </p>

</details>

### 💻 ただの yt-dlp ラッパーではありません

ダウンロードアプリの多くは、yt-dlp のコマンドを代わりに入力してくれるウィンドウにすぎません。Arroxy は違います。yt-dlp のコマンドは、一度実行すればそれで終わりです。Arroxy はすべてのダウンロードを、再起動しても消えない 1 つのキューで管理し、アプリ、`arroxy` コマンド、AI エージェントが同じキューを共有します。サイトに負担をかけないようリクエストの間隔を空け、サイトからペースを落とすよう求められたときは、待ってから自動で再試行します。yt-dlp で読み取れないリンクは gallery-dl に渡し、すでにダウンロードしたものも把握しています。失敗したときは、大量のログを見せて終わりにするのではなく、理由と直し方を伝えます。大量のオプションを覚えなくても、同じ数千のサイトを利用できます。

## <a id="install"></a>📥 インストール

| システム | ダウンロード |
| --- | --- |
| Windows | [![Windows インストーラー](https://img.shields.io/badge/Windows-インストーラー-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows、インストール不要](https://img.shields.io/badge/Windows-インストール不要-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![macOS、Apple シリコン](https://img.shields.io/badge/macOS-Apple%20シリコン-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![macOS、Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![Linux AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![Linux Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![Linux tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| チェックサム | [![SHA256 チェックサム](https://img.shields.io/badge/SHA256-チェックサム-4B5563?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**最新リリースの全ファイル →**](https://github.com/Arroxy/arroxy/releases/latest)

Windows 版と Linux 版は、64 ビットの Intel および AMD プロセッサー（x64）用です。

- **Windows：** インストーラー（Setup）は Arroxy をインストールします。インストール不要版（`Arroxy-win-x64-Portable.exe`）はそのまま実行できますが、設定、ログイン、ダウンロードの一覧は、実行ファイルの隣ではなく、インストーラー版と同じ場所に保存されます。どちらも署名されていないため、初回に Windows の警告が表示されることがあります。[Windows での初回起動](#windows-first-launch)をご覧ください。
- **macOS：** M シリーズの Mac は「Apple シリコン」、それ以外は「Intel」を選びます。ファイルを開き、Arroxy を「アプリケーション」フォルダーにドラッグしてください。
- **Linux：** 次のコマンド 1 つで、AppImage のインストール、メニューへの追加、リリースのチェックサムとの照合まで行います。

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
  ```

  Flatpak を使う場合：

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
  ```

  `curl` がない場合は、代わりに `wget -qO-` を使ってください。

インストーラー版、Mac アプリ、AppImage は自動でアップデートされます。インストール不要版は自動でアップデートされません。インストール版に切り替えるか、新しいファイルをダウンロードするかを選べます。`tar.gz` は新しいバージョンの入手先を案内し、Flatpak は `flatpak update` でアップデートします。

**Arroxy 0.7 をお使いでしたか？** 設定、プロファイル、ダウンロード、「探索」のログインは、どれを引き継ぐかを選んで移せます。未完了のダウンロードは一時停止のまま待機し、サイトによってはもう一度ログインが必要です。以前のデータは読み取るだけで、変更しません。元のバージョンに戻す方法も案内します。

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 Windows での初回起動</strong></summary>

インストーラーまたはインストール不要版を初めて開くと、「**Windows によって PC が保護されました**」と表示されることがあります。Arroxy の Windows 版は署名されていないため、SmartScreen には発行元がわかりません。この表示だけで、ファイルに問題があるということにはなりません。続けるには：

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="「Windows によって PC が保護されました」の画面。「詳細情報」のリンクに印が付いている">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="「詳細情報」をクリックした後の同じ画面。「実行」ボタンに印が付いている">
</p>

1. **詳細情報** (More info) をクリックします。
2. **実行** (Run anyway) をクリックします。

**スマート アプリ コントロール** (Smart App Control) はより厳しい保護機能で、一部の新しい Windows 11 PC では有効になっています。有効な場合、Arroxy や Arroxy に必要なツールは署名されていないため、Windows が実行を拒否することがあります。その場合、**実行** (Run anyway) ボタンは表示されません。Arroxy 側でこれを回避することはできません。

Microsoft Defender も、署名されていないアプリを検出することがあります。ファイルが削除された場合は、**Windows セキュリティ › ウイルスと脅威の防止 › 保護の履歴** から復元してください。

Arroxy は必ず[リリースページ](https://github.com/Arroxy/arroxy/releases/latest)からダウンロードしてください。ほかの場所で入手したファイルは削除し、リリースページからダウンロードし直してください。

| | インストーラー（Setup） | インストール不要版 |
| --- | :---: | :---: |
| インストール | する | しない（どこからでも実行可能） |
| 自動アップデート | あり | なし（インストール版または新しいファイルを提案） |
| スタート メニューへの登録 | あり | なし |
| アンインストール | Windows の設定から | 「設定」で **ログイン時に Arroxy を開く** をオフにしてから、ファイルを削除 |
| 設定、ログイン、ダウンロードの一覧 | `%LOCALAPPDATA%\Arroxy Core` | `%LOCALAPPDATA%\Arroxy Core` |
| `arroxy` コマンドライン | あり | なし |

どちらをアンインストールしても、設定、ログイン、ダウンロードの一覧はこのフォルダーに残ります。これらも削除するには、通知領域メニューで **Arroxyを終了** を選んでから、`%LOCALAPPDATA%\Arroxy Core` を削除してください。

別の PC に移行するには、通知領域メニューで **Arroxyを終了** を選び、このフォルダーを新しい PC の同じ場所にコピーします。設定と、Arroxy で行ったログインが引き継がれます。ダウンロードの一覧とライブラリも引き継がれますが、Arroxy はドライブを区別するため、新しい PC のドライブは別のものとして扱われます。以前の PC でダウンロードしたものは、ファイルをコピーしても、未接続のドライブにあると表示されます。

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 Linux での初回起動</strong></summary>

上のインストールコマンドを使えば、AppImage の準備はすべて済みます。ダウンロードした AppImage を自分で実行する場合は、先に実行権限を付けてください。

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

それでも開かない場合は、システムに FUSE（`fuse3`、ほとんどのデスクトップ環境には入っています）がない可能性があります。その場合は、マウントせずに実行してください。

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

一度起動すると、Arroxy がアプリ一覧にも表示されます。表示しないようにするには、「設定」の **アプリ一覧に Arroxy を表示** をオフにしてください。

`tar.gz` は、同じアプリを AppImage にせずにまとめたもので、FUSE は不要です。好きな場所に展開して実行してください。

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

Linux 版は x64 専用のため、Raspberry Pi などの ARM コンピューターでは動作しません。

</details>

<details>
<summary><strong><a id="check"></a>🔐 ダウンロードしたファイルの確認（SHA256）</strong></summary>

各リリースの [`SHA256SUMS`](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) にはチェックサムが記載されていて、ファイルが欠けたり変更されたりしていないことを確認できます。入手したファイルに対してお使いのシステムのコマンドを実行し、表示されたチェックサムが、その一覧にある同じファイルの行と一致すれば問題ありません。

- Windows：`certutil -hashfile Arroxy-win-x64-Setup.exe SHA256`
- macOS：`shasum -a 256 Arroxy-mac-arm64.dmg`
- Linux：`sha256sum Arroxy-linux-x64.AppImage`

念のため別の手段でも確認したい場合は、ファイルを [VirusTotal](https://www.virustotal.com) にアップロードしてください。

</details>

## <a id="use"></a>🚀 使い方

アプリでは、「ダウンロード」の入力欄にリンクを貼り付けて Enter キーを押します。ダウンロードがキューに表示され、判断が必要なら質問が出ます。完了後もそのままキューに残り、終了した日のところに表示されます。手元にあるものを探したり、再生したり、整理したりするには、**ライブラリ** を開きます。

<p>
<img src="ja/downloads-dark.webp" alt="「ダウンロード」画面。リンクを貼り付ける入力欄、設定項目の選択を待っている再生リスト、60 本中 14 本が完了した再生リスト、進行中のダウンロードがほかに 2 件、順番待ちが 2 件、「今日」の下に完了したダウンロード">
</p>

<p>
<img src="ja/done-dark.webp" alt="「ダウンロード」画面で完了済みだけを表示したところ。今日完了したダウンロードが 4 件あり、そのうち 1 件のメニューが開いて「フォルダーで表示」が見えている">
</p>

<p>
<img src="ja/table-dark.webp" alt="同じダウンロードをテーブルで表示したところ。それぞれの状態、サイズ、チャンネル、完了日時が並んでいる">
</p>

ターミナルからも同じことができます。Windows では PowerShell かコマンド プロンプト、macOS と Linux では好きなシェルを使ってください。

| コマンド | 内容 |
| --- | --- |
| `arroxy add "<link>"` | ダウンロードし、終わるまで経過を表示 |
| `arroxy plan --look-up "<link>"` | ダウンロードせずに内容を確認 |
| `arroxy task list` | ダウンロードの一覧を表示 |
| `arroxy library list` | 完了したダウンロードや自分のフォルダーなど、手元にあるものの一覧を表示 |
| `arroxy --help` | その他すべてのコマンドを表示 |

引用符は省略しないでください。多くのリンクに含まれる `&` は、ターミナルでは特別な意味を持ちます。

`arroxy` コマンドは、Windows のインストーラー、Linux 用インストールスクリプト、Homebrew Cask ではインストール時に、Mac アプリと `tar.gz` では初回起動時に追加されます。その後、ターミナルを開き直してください。Linux でコマンドがまだ見つからない場合は、いったんログアウトしてからログインし直してください。インストール不要版、Flatpak、自分でダウンロードした AppImage では追加されません。

## <a id="agent"></a>🤖 AI エージェントに頼む

Windows、macOS、Linux のどれでも、エージェントから Arroxy を使えます。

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
<kbd>+ MCP 対応のアプリならどれでも</kbd>
</p>

- **Claude Code**、**Codex** などのコーディングエージェント：次の 1 行をエージェントに貼り付けます。エージェントが自動で Arroxy を追加してエージェントの再起動が必要かどうかを伝えるか、先に Arroxy をインストールまたはアップデートするよう求めます。

  ```text
  Arroxyに接続してください。`arroxy agents prompt` を実行し、出力される内容に従ってください。コマンドが見つからない場合は、`~/.local/bin/arroxy agents prompt` を試してください。どちらもうまくいかない場合は、arroxy.comからArroxyをインストールまたはアップデートして一度開き、そのあとあなたを再起動するよう私に伝えてください。
  ```

  Flatpak や、自分でダウンロードした AppImage では `arroxy` コマンドが追加されないため、代わりに Arroxy の **エージェント** で **プロンプトをコピー** をクリックし、それを貼り付けてください。
- **Claude Desktop**（Windows と macOS）、**VS Code**、**VSCodium**、**LM Studio**、**Grok Build**、**Kiro**：Arroxy で **エージェント** を開き、使うアプリのボタンをクリックします。アプリが開き、Arroxy を追加する前に確認を求めます。

<p>
<img src="ja/agents-dark.webp" alt="「エージェント」画面。Claude Desktop、Grok Build、VS Code、VSCodium、LM Studio、Kiro のボタンが 1 つずつあり、Claude Code や Codex などのコーディングエージェント用に「プロンプトをコピー」がある">
</p>

あとは普段の言葉で頼むだけです。たとえば：

- 「この再生リストを MP3 でダウンロードして。新しいものから 10 件だけ：`<link>`」
- 「失敗したダウンロードはどれ？ 原因は？ 今ならできそうなものは再試行して。」
- 「再開していいと言うまで、ダウンロードを全部一時停止しておいて。」
- 「ムービーフォルダーをライブラリに表示して。あと、デッサン講座の次のレッスンはどれ？」
- 「遠近法の話が出てくる動画はどれ？ 何分あたり？」

Arroxy を開いておく必要はありません。エージェントの初回リクエストで、ウィンドウを表示せずに起動します（Flatpak の場合は、先に Arroxy を開いてください）。Windows のインストール不要版は接続できないため、インストーラー版を使ってください。削除は別の操作なので、エージェントのアプリは毎回、削除してよいか事前に確認できます。また、プロキシ経由にするなど Arroxy の接続方法を変更する前や、Arroxy で使う yt-dlp、gallery-dl、FFmpeg をコンピューターで見つかったものに切り替える前にも、エージェントはあなたに確認します。

**手動で追加する場合**：MCP に対応したほかのアプリでは、アプリの設定にある MCP サーバーに次の内容を追加してください。`you` と書かれている部分には、自分のユーザー名を入れます。インストール方法に合った正確な設定項目は、**エージェント** に表示されます。

**VSCodium** では、Cline や Roo Code など、使っているエージェントの拡張機能を接続してください。MCP サーバーのリストは拡張機能ごとに別々です。[Claude Code と Codex 用の 1 行](#agent)を拡張機能に貼り付けるか、拡張機能の MCP 設定に次の内容を追加してください。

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

インストール不要版は、起動のたびに新しいフォルダーに展開されるため、追加できる設定がありません。代わりにインストーラー版を使ってください。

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

インストールスクリプトの場合（AppImage を自分でダウンロードした場合は、下のブロックの最後のパスをそのファイルのパスに置き換えてください）：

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

Flatpak の場合（エージェントから使う前に Arroxy を開いておいてください）：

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

`tar.gz` の場合（初回起動後）：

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

<sub>ページ上部の画像に登場する映画： <a href="https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0">Singularity © Blender Studio, CC BY-SA</a> · <a href="https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95">Spring © Blender Foundation, CC BY</a> · <a href="https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96">Cosmos Laundromat © Blender Foundation, CC BY</a></sub>

## <a id="privacy"></a>🔒 プライバシー

Arroxy にアカウント登録はなく、ダウンロード、ライブラリとその再生の記録、プロファイル、ログインはお使いのコンピューターに保存されます。匿名の使用状況レポートを送信しますが、法律で同意が必要な地域では先に確認し、それ以外の地域ではオンになっています。レポートはいつでもオフにできます。レポートには、Arroxy のバージョン、インストールの方法と時期、お使いのシステムと言語、各サイトでのダウンロードの成功頻度、一部のダウンロードが失敗した理由、ログインの有無、サイトがどう応答したか、サイトが求めたものを Arroxy が持っていたかどうか、ツールのセットアップ結果が含まれます。使い方についても、名前だけが含まれます。対象は、使用した機能とボタン（コマンドラインや AI エージェントアプリを含む）、動画、音声、画像、その他のファイルをそれぞれダウンロードしたかどうか（その他のファイルについては ZIP や PDF などの形式も含まれますが、ファイル名は決して含まれません）、変更した設定、Arroxy からのお願い（GitHub でスターを付ける、フィードバックを送るなど）が表示されたかどうかと、それに同意したかどうかです。リンク、ファイル、ログイン情報、設定の値がレポートに含まれることは一切ありません。Arroxy のサーバーでは、ご利用の国も集計します。フィードバックは「送信」を押したときにだけ送られ、送られる内容はすべてフォームに表示されます。診断情報をオフにしない限り、その内容には Arroxy のログの末尾部分も含まれます。フィードバックにリンクを追加する前には、必ず同意を求めます。SponsorBlock をオンにするか、すでに持っている動画に使うと、Arroxy は少数の YouTube 動画の情報をまとめて SponsorBlock のサーバーに問い合わせ、その中から目的の動画を自分で選び出します。そのため、どの動画なのかは SponsorBlock のサーバーに伝わりませんが、お使いの IP アドレスは伝わります。「歌詞」をオンにするか、曲を選んで歌詞を取得すると、その曲のタイトル、アーティスト名、長さと、お使いの IP アドレスが lrclib.net に伝わります。

## <a id="help"></a>💬 ヘルプとフィードバック

うまく動かないことや、足りない機能がありますか？アプリのサイドバーの **フィードバック** から送るか、[Issue を作成](https://github.com/Arroxy/arroxy/issues)するか、[Discord](https://discord.gg/ueGvXwQH8y) で質問してください。お使いのシステムと、行った操作も書いてください。

寄付は任意です。[DONATE.md](../../DONATE.md) をご覧ください。

## <a id="contributing"></a>🤝 開発への参加

[CONTRIBUTING.md](../../CONTRIBUTING.md) では Arroxy の作りと、すべての変更が従うルールを説明しています。用語は [GLOSSARY.md](../../GLOSSARY.md)、画面のデザインは [DESIGN.md](../../DESIGN.md) にまとめています。

## <a id="terms"></a>📜 利用条件

Arroxy は、あなたが指定したものをダウンロードします。ダウンロードする権利があるコンテンツのためのアプリです。ご自身のコンテンツ、誰でもコピーできるもの、そして権利者、サイト、または法律によってダウンロードが認められているものが対象です。それ以外のものには使わないでください。また、権利のないものを共有したり販売したりしないでください。

ダウンロードする内容とその使い方への責任と、各サイトの利用規約やお住まいの地域の法律を守る責任は、あなたにあります。スクリプトや AI エージェントがあなたの代わりに追加したダウンロードについても同じです。何をダウンロードする権利があるかを、Arroxy は判断できません。

Arroxy は自由ソフトウェアで、無保証で提供されます。法律で認められる範囲において、あなたによる Arroxy の使い方について、開発者は責任を負いません。全文は[ライセンス](../../LICENSE)（AGPL 第 15 条～第 17 条）にあります。

ウィンドウでの最初のダウンロードの前に、Arroxy はこの内容を短くまとめて表示し、**理解しました** を押すよう求めます。押すまでの間、ウィンドウで追加したダウンロードは待機します。バージョン 1.4.1 以降では、ターミナル、スクリプト、サーバー、AI エージェントから追加したダウンロードはすぐに始まり、利用条件を伝える短いお知らせが一度だけ表示されます。1.4.0 では、先に Arroxy を実行する環境に `ARROXY_TERMS=understood` を設定してください。`arroxy terms` を実行すると、ターミナルで内容を確認できます。

Arroxy は [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[gallery-dl](https://github.com/mikf/gallery-dl)、[FFmpeg](https://ffmpeg.org) を利用して作られています。名前のリストに合う動画を見つける仕組みは [spotDL](https://github.com/spotDL/spotify-downloader) の考え方を参考にしていますが、そのコードは一切使っていません。

## <a id="licence"></a>⚖ ライセンス

[GNU AGPL v3 以降](../../LICENSE)。

## <a id="star-history"></a>⭐ スター数の推移

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="GitHub での Arroxy のスター数の推移を、初日から今日まで示す折れ線グラフ">
  </picture>
</a>
