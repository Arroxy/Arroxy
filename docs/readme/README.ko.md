<!-- Translated from README.md at 130f3fd38927a2113f59fbe2653fc7b0194ed1d8. -->

<div align="center">

<img src="../../build/banners/ko-40a691a4ed.jpg" alt="Arroxy. 링크를 붙여 넣거나 그냥 둘러보세요. 앞에는 붙여 넣은 링크와 ‘다운로드’ 버튼, 최고 8K 동영상 품질 옵션이 보이고, 뒤에는 ‘탐색’에서 연 채널 페이지가 보인다" width="1200">

# Arroxy

YouTube를 비롯한 수천 개 사이트를 지원하는 무료 오픈 소스 다운로더입니다. 브라우저가 내장되어 있고 명령줄에서도 쓸 수 있습니다. Windows, macOS, Linux를 지원합니다.

광고도, 회원 가입도, 유료 요금제도, 사용량 제한도 없습니다.

**링크를 붙여 넣거나 AI 에이전트에게 부탁하세요:** Claude, Codex, VS Code, LM Studio 등을 지원합니다. [1분 만에 연결하기 →](#agent)

[**↓ Arroxy 설치**](#install) &nbsp;·&nbsp; [**웹사이트**](https://arroxy.com)

<p>
<a href="#agent"><img src="ko/way-ask-dark.webp" alt="AI 에이전트 지원: Claude, Codex, VS Code, LM Studio. 영화 세 편을 다운로드해 달라는 요청과, Arroxy가 다운로드를 마친 뒤 에이전트가 한 답변" width="462"></a>
<a href="#use"><img src="ko/way-paste-dark.webp" alt="링크 붙여 넣기: Arroxy에 붙여 넣은 동영상 링크와 1080p부터 8K까지의 해상도 선택지. 해상도마다 파일 크기가 표시되어 있다" width="368"></a>
</p>

<p>
  <img src="https://img.shields.io/badge/AI%20에이전트%20지원-30363d?style=flat" alt="AI 에이전트 지원" height="22">
  <img src="https://img.shields.io/badge/내장%20브라우저-30363d?style=flat" alt="내장 브라우저" height="22">
  <img src="https://img.shields.io/badge/내%20계정으로%20로그인-30363d?style=flat" alt="내 계정으로 로그인" height="22">
  <img src="https://img.shields.io/badge/최대%208K-30363d?style=flat" alt="최대 8K" height="22">
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <img src="https://img.shields.io/badge/Dolby%20오디오-30363d?style=flat" alt="Dolby 오디오" height="22">
  <img src="https://img.shields.io/badge/동영상%20일부만-30363d?style=flat" alt="동영상 일부만" height="22">
  <img src="https://img.shields.io/badge/재생목록%20및%20채널-30363d?style=flat" alt="재생목록 및 채널" height="22">
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <img src="https://img.shields.io/badge/자막-30363d?style=flat" alt="자막" height="22">
  <img src="https://img.shields.io/badge/라이브러리와%20플레이어-30363d?style=flat" alt="라이브러리와 플레이어" height="22">
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <img src="https://img.shields.io/badge/명령줄-30363d?style=flat" alt="명령줄" height="22">
  <img src="https://img.shields.io/badge/수천%20개%20사이트-30363d?style=flat" alt="수천 개 사이트" height="22">
</p>

**언어:** [Deutsch](README.de.md) · [English](../../README.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Nederlands](README.nl.md) · [Polski](README.pl.md) · [Português (Brasil)](README.pt.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [Русский](README.ru.md) · [Українська](README.uk.md) · [简体中文](README.zh.md) · [繁體中文](README.zh-Hant.md) · [日本語](README.ja.md) · **한국어**

[Windows에서 처음 실행하기](#windows-first-launch) · [Linux에서 처음 실행하기](#linux-first-launch) · [다운로드한 파일 확인](#check)

[![릴리스](https://img.shields.io/github/v/release/Arroxy/arroxy?label=릴리스&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![라이선스](https://img.shields.io/badge/라이선스-AGPL--3.0--or--later-blue)](../../LICENSE) ![언어](https://img.shields.io/badge/언어-16-blue)

[![Discord 커뮤니티 참여](https://img.shields.io/badge/Discord%20커뮤니티%20참여-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/ueGvXwQH8y)
[![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/arroxy_app)

Arroxy 덕분에 시간을 아꼈다면 ⭐를 눌러 주세요. 다른 사람들이 Arroxy를 찾는 데 도움이 됩니다.

</div>

동영상과 음악은 물론 그 밖의 것까지, [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md)와 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md)의 지원 목록에 있는 모든 사이트에서 다운로드할 수 있습니다. 링크가 파일로 바로 연결되면 어떤 파일이든 저장할 수 있습니다. 링크를 붙여 넣으면 알맞은 파일을 받을 수 있고, 앱 안에서 사이트를 둘러보다가 보고 있는 페이지를 바로 다운로드할 수도 있습니다.

## 목차

- [✨ 주요 기능](#features)
- [🧰 전체 기능](#everything)
- [📥 설치](#install)
- [🚀 사용 방법](#use)
- [🤖 AI 에이전트에게 부탁하기](#agent)
- [🔒 개인정보 보호](#privacy)
- [💬 도움말 및 피드백](#help)
- [🤝 기여하기](#contributing)
- [📜 이용 조건](#terms)
- [⚖ 라이선스](#licence)
- [⭐ 스타 수 추이](#star-history)

## <a id="features"></a>✨ 주요 기능

**링크만 붙여 넣으면 파일을 받을 수 있습니다.** 옵션은 Arroxy가 알아서 무난하게 고르므로 평소에는 따로 정할 것이 없습니다. 바꾸고 싶을 때는 어떤 옵션이든 클릭 한 번이면 열립니다.

<p>
<img src="ko/paste-dark.webp" alt="붙여 넣은 링크 하나와 ‘다운로드’ 버튼, 프로필. 옆에는 최고 8K 동영상 품질 옵션이, 아래에는 진행 중이거나 완료된 다운로드가 보인다">
</p>

<table>
<tr>
<td width="50%">
<h3>재생목록과 채널</h3>
<p>재생목록이나 채널을 통째로 받거나 원하는 동영상만 골라 받으세요. 일부에는 다른 프로필을 지정할 수도 있습니다.</p>
<p><a href="#g-lists">재생목록</a> →</p>
</td>
<td width="50%">
<img src="ko/tableList-dark.webp" alt="일부에 다른 프로필을 지정한 재생목록. 첫 강의는 ‘4K 동영상’, 두 개는 ‘오디오만’, 나머지는 ‘1080p 동영상’">
</td>
</tr>
<tr>
<td width="50%">
<h3>제공되는 모든 품질, 최고 8K</h3>
<p>동영상이 제공하는 해상도를 SDR과 HDR 모두 확인할 수 있으며, 옵션마다 파일 크기도 표시됩니다. 선택은 프로필에 맡겨도 되고 직접 해도 됩니다.</p>
<p><a href="#g-quality">품질</a> · <a href="#g-sound">오디오</a> →</p>
</td>
<td width="50%">
<img src="ko/tableQuality-dark.webp" alt="품질을 묻는 다운로드. 사이트가 제공하는 모든 크기가 해상도와 코덱별, SDR과 HDR별로 나와 있고 프로필이 고른 것이 표시되어 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>원하는 오디오, 원하는 자막</h3>
<p>오디오 언어를 고르고, Dolby로 받을지 일반 오디오로 받을지도 정하세요. 오디오만 MP3로 저장할 수도 있습니다. 자막은 동영상에 있는 모든 언어로 받을 수 있습니다.</p>
<p><a href="#g-sound">오디오</a> · <a href="#g-extras">자막</a> →</p>
</td>
<td width="50%">
<img src="ko/tableSound-dark.webp" alt="받을 오디오와 자막을 묻는 다운로드. 오디오는 7개 언어로 영어가 원본이며 트랙마다 비트레이트와 크기가 표시되고, 사람이 작성한 자막은 12개 언어가 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>앱 안에서 둘러보기</h3>
<p>‘탐색’은 내장 브라우저입니다. 페이지를 열면 그곳의 동영상 등을 클릭 한 번으로 다운로드할 수 있습니다. 다운로드 목록은 페이지 옆에 표시됩니다.</p>
<p><a href="#g-explore">탐색</a> →</p>
</td>
<td width="50%">
<img src="ko/tableExplore-dark.webp" alt="채널의 동영상 페이지를 연 ‘탐색’. 주소 옆에 ‘다운로드’ 버튼이 있고, 페이지 옆 패널에 ‘다운로드’ 화면이 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>가진 것을 모두 모은 라이브러리</h3>
<p>다운로드한 모든 것을, 원래 가지고 있던 동영상과 음악 폴더와 함께 한곳에서 보세요. 필터로 찾고, Arroxy에서 재생하고, 멈춘 곳부터 이어서 볼 수 있습니다.</p>
<p><a href="#g-library">라이브러리</a> · <a href="#g-player">플레이어</a> →</p>
</td>
<td width="50%">
<img src="ko/tableShelf-dark.webp" alt="‘라이브러리’ 화면. 앨범, 영화, 가족 동영상, 강좌가 그림으로 나와 있고, 그 위에는 이어서 재생할 강좌와 동영상이, 옆에는 필터가 세로로 늘어서 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>강좌와 메모</h3>
<p>번호가 붙은 강의가 든 폴더는 섹션과 PDF, 시청한 강의까지 한눈에 보이는 강좌로 표시됩니다. 동영상의 어느 순간에든 메모를 남기세요. 메모는 직접 고른 폴더의 Markdown 파일에 저장됩니다.</p>
<p><a href="#g-courses">강좌와 메모</a> →</p>
</td>
<td width="50%">
<img src="ko/tableCourse-dark.webp" alt="‘라이브러리’에서 연 그림 강좌. 강의가 세 섹션으로 나뉘어 있고, 8개 중 4개를 시청했으며, PDF로 된 재료 목록과 ‘이어서 재생’ 버튼이 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>동영상 일부만</h3>
<p>타임라인에서 챕터를 고르거나 시작과 끝 시간을 입력하세요.</p>
<p><a href="#g-extras">동영상 구간과 자막</a> →</p>
</td>
<td width="50%">
<img src="ko/tablePart-dark.webp" alt="그림 강좌 동영상에서 다운로드할 부분을 고르는 화면. 타임라인과 목록에 나온 챕터에서 고르거나 시작과 끝 시간을 입력한다">
</td>
</tr>
<tr>
<td width="50%">
<h3>프로필</h3>
<p>동영상으로 받을지 오디오만 받을지, 품질, 형식, 폴더까지 원하는 저장 방식을 정해 두세요. 그런 다음 다운로드할 때마다 프로필을 고르거나, 링크마다 알맞은 프로필이 적용되게 하면 됩니다.</p>
<p><a href="#g-profiles">프로필</a> →</p>
</td>
<td width="50%">
<img src="ko/tableProfiles-dark.webp" alt="‘프로필’에서 연 ‘1080p 동영상’ 프로필. 다운로드 대상, 최고 품질, 자막, 폴더가 맨 위에 고정되어 있고, 나머지 옵션은 모두 아래 섹션에 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>미디어 서버에 맞춘 파일 정리</h3>
<p>‘음악’이나 ‘TV 프로그램’ 같은 라이브러리 유형을 고르면 다운로드마다 알맞은 폴더에 알맞은 이름으로 저장됩니다.</p>
<p><a href="#g-files">파일 저장 위치</a> →</p>
</td>
<td width="50%">
<img src="ko/tableLibrary-dark.webp" alt="라이브러리 유형을 ‘음악’으로 정한 ‘오디오만’ 프로필의 파일 저장 위치. 아티스트 폴더 아래에 앨범별 폴더가 있고, 파일 이름은 트랙 번호로 시작한다">
</td>
</tr>
<tr>
<td width="50%">
<h3>다운로드한 파일 편집하기</h3>
<p><strong>다운로드</strong>나 <strong>라이브러리</strong>에서 다운로드가 끝난 동영상의 <strong>…</strong> 메뉴를 열면 구간을 자르거나, 오디오를 추출하거나, 동영상을 변환할 수 있습니다.</p>
<p><a href="#g-finished">완료된 다운로드</a> →</p>
</td>
<td width="50%">
<img src="ko/fileConvert-dark.webp" alt="완료된 동영상의 ‘변환’ 화면. 동영상 코덱으로 H.265가 선택되어 있고, 사본은 같은 폴더에 저장되며 원래 파일은 그대로 남는다는 안내가 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>어느 앱에서든 다운로드</h3>
<p>링크를 복사하고 Ctrl+Shift+D(Mac에서는 ⇧⌘D)를 누르세요. Arroxy가 창을 열지 않고 다운로드합니다.</p>
<p><a href="#g-daily">매일 쓰는 기능</a> →</p>
</td>
<td width="50%">
<img src="ko/tableHotkey-dark.webp" alt="다운로드 단축키(Windows와 Linux에서는 Ctrl+Shift+D, macOS에서는 Shift+Cmd+D). 아래의 ‘다운로드’ 화면에는 이 단축키로 시작한 항목이 보인다">
</td>
</tr>
<tr>
<td width="50%">
<h3>AI 에이전트에게 부탁하기</h3>
<p>Claude, Codex 같은 에이전트에게 평소 말하듯 부탁하세요. Arroxy로 다운로드하고 파일이 저장될 때까지 진행 상황을 확인해 줍니다.</p>
<p><a href="#agent">1분 만에 연결하기</a> →</p>
</td>
<td width="50%">
<img src="ko/agents-dark.webp" alt="‘에이전트’ 화면. Claude Desktop, Grok Build, VS Code, VSCodium, LM Studio, Kiro 버튼이 하나씩 있고, Claude Code나 Codex 같은 코딩 에이전트를 위한 ‘프롬프트 복사’가 있다">
</td>
</tr>
<tr>
<td width="50%">
<h3>취향대로 꾸미기</h3>
<p>오로라가 펼쳐지는 Aurora를 비롯한 여덟 가지 테마 중 낮과 밤에 쓸 테마를 하나씩 고르세요. 어떤 테마에든 유리 효과를 줄 수 있고, 강조 색상과 글꼴도 원하는 대로 바꿀 수 있습니다.</p>
<p><a href="#g-settings">설정</a> →</p>
</td>
<td width="50%">
<img src="ko/themes.webp" alt="일곱 가지 테마로 본 ‘다운로드’ 화면. Aurora는 어두운 모드와 밝은 모드 둘 다, 나머지 여섯 테마는 각각 절반은 어둡게, 절반은 밝게 나와 있다">
</td>
</tr>
</table>

그 밖에도:

- **한 번만 로그인하면** 비공개 동영상처럼 내 계정으로 볼 수 있는 것을 다운로드할 수 있습니다. 로그인은 평소 쓰는 브라우저, 쿠키 파일 또는 ‘탐색’에서 가져옵니다. 사이트는 다운로드를 많이 하는 계정을 제한하거나 차단할 수 있습니다.
- **어떤 파일이든 저장하세요.** 디스크 이미지, 앱, 압축 파일, 문서로 바로 연결되는 링크를 붙여 넣으면 Arroxy가 파일을 원래 이름으로, 있는 그대로 저장합니다. 도중에 링크가 작동하지 않게 되어도 이미 받은 부분은 그대로 유지됩니다. 같은 파일의 새 링크를 넣으면 중단된 지점부터 이어서 다운로드하고, 사이트가 이어받기를 지원하지 않으면 새 링크로 처음부터 다시 다운로드합니다.
- **어디서 한 말인지 찾으세요.** **스크립트**에서 동영상에 나온 말을 검색하고, 동영상 옆에서 텍스트를 읽을 수 있습니다.
- **다운로드는 원하는 대로 조절하세요.** 다운로드를 일시 중지하거나 재개할 수 있고, 다시 시도할 수도 있습니다. 사용자 결정이 필요하면 Arroxy가 묻고 답을 기다립니다.
- **명령줄에서도 쓸 수 있습니다.** 스크립트나 AI 에이전트의 터미널에서도 앱과 똑같은 다운로드와 옵션을 그대로 사용합니다.

## <a id="everything"></a>🧰 전체 기능

<details open>
<summary><strong><a id="g-daily"></a>⚡ 매일 쓰는 기능</strong></summary>

- **어느 앱에서든 다운로드하세요.** 링크를 복사하고 Ctrl+Shift+D(Mac에서는 ⇧⌘D)를 누르면 Arroxy가 창을 열지 않고 다운로드합니다. 키는 바꿀 수 있습니다. 이런 단축키를 허용하지 않는 데스크톱 환경에서는 링크를 Arroxy에 붙여 넣으세요.

  <p>
  <img src="ko/hotkey-dark.webp" alt="다운로드 단축키(Windows와 Linux에서는 Ctrl+Shift+D, macOS에서는 Shift+Cmd+D)와 이 단축키로 시작되어 ‘다운로드’에 나타난 다운로드">
  </p>

- **복사한 링크가 기다리고 있습니다.** 다른 앱에서 복사한 링크는 새 다운로드 입력란에 들어가 바로 조회할 수 있습니다. 필요 없으면 ‘실행 취소’를 누르세요.
- **어디에나 붙여 넣으세요.** 창 어디에서든 Ctrl+V(Mac에서는 ⌘V)로 붙여 넣을 수 있습니다. **여러 링크**에는 어떤 텍스트든 붙여 넣거나 `.txt`, `.csv`, `.html`, 북마크 파일을 끌어다 놓을 수 있습니다. 링크가 사이트별로 묶이므로 원하지 않는 것만 선택 해제하면 됩니다.
- **창을 닫아도 계속됩니다.** 알림 영역(Mac에서는 메뉴 막대)이 있는 데스크톱에서는 그곳에서 계속 실행되며, 로그인할 때 자동으로 열리게 할 수도 있습니다.
- **종료하거나 업데이트해도 잃는 것이 없습니다.** 다운로드는 일시 중지되었다가 다음에 시작할 때 이어집니다.
- **알림**: 다운로드에 사용자의 조치가 필요하면 알려 줍니다.

</details>

<details open>
<summary><strong><a id="g-quality"></a>🎞 품질과 형식</strong></summary>

- 최대 8K와 가장 높은 프레임 속도를 지원하며, 원하면 HDR로 받습니다.
- **품질 선택**: 동영상이 제공하는 모든 크기를 해상도와 코덱별, SDR과 HDR별로 보여 주고 프로필이 고른 것을 표시합니다. **이 형식을 선택한 이유는?** 항목에서는 무엇이 선택을 결정했는지 볼 수 있습니다.

  <p>
  <img src="ko/quality-dark.webp" alt="품질을 묻는 다운로드. 사이트가 제공하는 모든 크기가 해상도와 코덱별, SDR과 HDR별로 나와 있고 프로필이 고른 것이 표시되어 있다">
  </p>

- MP4, MKV, WebM을 지원하며, 사이트가 해당 코덱을 제공하면 변환하지 않습니다.
- **사이트에 없는 코덱도 원하는 대로**: AV1, VP9, H.264, H.265 중에서 고르고 **사이트에 없으면 변환**을 켜면 다운로드가 끝난 뒤 Arroxy가 H.264, H.265 또는 AV1로 변환합니다. 가능하면 그래픽 카드를 사용합니다. TV용 프로필과 공유용 프로필은 처음부터 이렇게 되어 있습니다.

  **동영상 하나만**(‘먼저 선택’): 코덱을 고르고 ‘변환’에 체크하면, 사이트가 그 코덱으로 제공하지 않는 크기마다 어느 코덱에서 변환하는지 표시됩니다.

  <p>
  <img src="ko/convert-dark.webp" alt="동영상 하나의 선택 화면. 코덱은 H.265이고 ‘사이트에 없으면 H.265 코덱으로 변환’에 체크되어 있다. 모든 크기가 H.265 파일이며, 카드에 ‘AV1에서 변환 예정’ 또는 ‘VP9에서 변환 예정’이라고 표시되어 있다">
  </p>

  <details>
  <summary><strong>프로필이나 ‘설정’에서 한 번만 정해 두기</strong></summary>

  **프로필**에서: 그 프로필을 쓰는 모든 다운로드에 적용됩니다.

  <p>
  <img src="ko/codec-dark.webp" alt="‘1080p 동영상’ 프로필의 영상 옵션. 동영상 코덱은 H.265, ‘사이트에 없으면 변환’은 켜져 있고, 변환 품질과 변환 속도도 고를 수 있다">
  </p>

  **설정 › 동영상 및 오디오**에서: 프로필에 따로 정해 둔 것이 없으면 모든 다운로드에 적용됩니다.

  <p>
  <img src="ko/encoding-dark.webp" alt="‘설정’의 ‘동영상 및 오디오’에 있는, 모든 다운로드에 적용되는 영상 옵션. 동영상 코덱은 H.265, ‘사이트에 없으면 변환’은 켜져 있고, 변환 품질과 변환 속도도 고를 수 있다">
  </p>

  </details>
- **원하는 최고 프레임 속도**: 사이트에 그보다 높은 것만 있으면, 새 다운로드든 완료된 다운로드든 Arroxy로 그 속도까지 낮출 수 있습니다.
- 변환 품질과 속도를 쉬운 말로 고르고, 프로세서나 그래픽 카드(NVIDIA, Intel, AMD, Apple)로 변환합니다.
- AI 업스케일, 향상된 비트레이트, 손상됨, 워터마크 있음 등 형식의 실제 상태를 표시합니다. AI 업스케일 형식은 쓸 만한 다른 형식이 있으면 건너뜁니다.
- 로그인하면 더 나은 품질이나 원본 파일을 받을 수 있을 때 알려 줍니다.

</details>

<details>
<summary><strong><a id="g-sound"></a>🔊 오디오</strong></summary>

- **오디오만** 받을 때는 MP3, M4A, Opus, FLAC, WAV 또는 사이트가 제공하는 형식 그대로 저장합니다. 품질은 ‘최고’, ‘가장 작은 파일’, ‘무손실’ 중에서 고릅니다.
- 동영상에 Dolby나 서라운드 트랙이 있으면 받을 수 있습니다.

  <p>
  <img src="ko/sound-dark.webp" alt="받을 오디오와 자막을 묻는 다운로드. 오디오는 7개 언어로 영어가 원본이며 트랙마다 비트레이트와 크기가 표시되고, 사람이 작성한 자막은 12개 언어가 있다">
  </p>

  <p>
  <img src="ko/dolby-dark.webp" alt="받을 오디오를 묻는 콘서트 동영상. Opus, AAC, Dolby Digital Plus, Dolby Digital 트랙이 있다">
  </p>

- **한 파일에 여러 언어의 오디오를** 각각 별도의 트랙으로 담을 수 있습니다. 기본적으로 내 언어를 고르고, 없으면 원본을 고릅니다. AI 더빙과 화면 해설 트랙은 따로 지정하지 않는 한 건너뜁니다.
- **안정적인 볼륨**(사이트에서 음량 차이를 줄인 버전)과 **음량 균일화**를 지원합니다.
- 음악과 팟캐스트의 커버는 정사각형으로 저장합니다.
- **플레이어에 맞춘 노래 태그**: 노래가 앨범별로 묶이고, 사이트에 나와 있으면 날짜는 노래의 발매일로 기록됩니다. 아티스트 본인의 채널에서 받은 뮤직비디오는 제목에 노래 제목만 남길 수 있습니다.

</details>

<details>
<summary><strong><a id="g-extras"></a>📝 자막과 부가 항목</strong></summary>

- 자막은 SRT, WebVTT, ASS, LRC로 저장합니다. 사람이 작성한 자막이든 자동 생성 자막이든 동영상에 있는 모든 언어로 받을 수 있고, 원하는 트랙만 고를 수도 있습니다.
- **자막 저장 방식**: 동영상 안, 별도 파일(동영상 옆이나 자막 폴더), 또는 둘 다. **“스크립트”에만**을 고르면 자막의 텍스트만 보관해 **스크립트** 탭에서 읽고 **스크립트** 페이지에서 검색할 수 있습니다. **자막만** 프로필을 쓰면 자막만 다운로드합니다.
- **자막 가져오기**: 이미 있는 동영상의 자막을 받을 수 있습니다. 언어를 고르면 Arroxy가 동영상을 다시 다운로드하지 않고 자막 파일을 동영상 옆에 저장하거나, 동영상 안에 넣거나, 읽을 수 있게 텍스트만 보관합니다.
- **자막을 켠 상태로 재생**: 대부분의 플레이어에서 동영상에 포함된 첫 번째 언어의 자막이 자동으로 표시됩니다.
- **SponsorBlock**: 스폰서 구간, 인트로 등을 그대로 두거나, 챕터로 표시하거나, 잘라낼 수 있습니다.
- 동영상의 일부만 받을 때는 타임라인에서 챕터를 고르거나 시간을 입력합니다. 가장 가까운 키프레임에서 자르거나 지정한 시간에 정확하게 자를 수 있습니다.

  <p>
  <img src="ko/part-dark.webp" alt="그림 강좌 동영상에서 다운로드할 부분을 고르는 화면. 타임라인과 목록에 나온 챕터에서 고르거나 시작과 끝 시간을 입력한다">
  </p>

- 태그, 챕터, 커버를 파일에 기록합니다. 원하면 썸네일과 설명을 별도 파일로도 저장합니다.
- **가사**: 옵션을 켜면 노래의 가사도 함께 받습니다. 노래를 받은 사이트에 가사가 있으면 그것을 쓰고, 없으면 [lrclib.net](https://lrclib.net)에서 찾습니다. 가사는 노래의 태그에 기록하고, 노래 옆에 `.lrc` 파일로도 저장합니다. 이미 있는 노래에는 **lrclib.net에서 가사 가져오기**로 가사를 추가할 수 있습니다.
- 목록을 다운로드할 때 재생목록 파일(`.m3u`)도 함께 만들 수 있습니다.
- **동영상에서 하는 말을 글로 읽기**: 완료된 동영상 또는 오디오 다운로드에는 **스크립트** 탭이 있습니다. **스크립트 가져오기**를 누르면 동영상을 다시 다운로드하지 않고 사이트에 있는 자막의 텍스트를 시간과 함께 Arroxy에 보관합니다. 단어를 찾거나, 복사하거나, 텍스트 또는 자막으로 저장할 수 있고, AI 에이전트도 읽을 수 있습니다.
- **스크립트** 페이지에서는 다운로드한 파일과 내 폴더의 자막에 나오는 모든 말은 물론 이름과 설명까지 검색할 수 있습니다. 여기서 동영상을 열면 텍스트를 옆에 두고 읽을 수 있습니다. 줄을 누르면 그곳부터 재생하거나, 복사하거나, 메모에 저장할 수 있습니다. **내보내기**를 누르면 전체 텍스트를 복사하거나 저장할 수 있습니다.
- **챕터별로 나누기**: 챕터마다 번호가 붙은 파일로 저장하고, 원하면 전체 파일도 함께 남깁니다.

</details>

<details open>
<summary><strong><a id="g-lists"></a>📋 재생목록, 채널, 목록</strong></summary>

- 재생목록, 채널(동영상, Shorts, 지난 라이브 스트림, 팟캐스트, 재생목록), 앨범, 믹스, 좋아요 표시한 동영상, 나중에 볼 동영상, 검색 결과, 프로그램, 피드, 갤러리, 게시물을 지원합니다.
- YouTube Music의 팟캐스트 페이지나 채널의 ‘팟캐스트’ 탭에서는 팟캐스트마다 별도 폴더에 다운로드됩니다.
- 채널의 재생목록이나 아티스트의 앨범처럼 목록 안에 또 목록이 있으면 그 안까지 찾아 들어갑니다.
- **목록에 포함된 동영상**이면 그 동영상만 받을지 목록 전체를 받을지 묻습니다.
- 몇 개를, 무엇을, 어떤 순서로 받을지 정하세요. 직접 하나씩 선택하고 일부에는 다른 프로필을 지정할 수도 있습니다.

  <p>
  <img src="ko/list-dark.webp" alt="재생목록에서 어떤 동영상을 받을지 묻는 화면. 강의 5개가 선택되어 있고, 모두 같은 프로필이 지정되어 있으며, ‘동영상 5개 다운로드’ 버튼이 보인다">
  </p>

  <p>
  <img src="ko/perItem-dark.webp" alt="같은 재생목록에서 일부에 다른 프로필을 지정한 화면. 첫 강의는 ‘4K 동영상’, 두 개는 ‘오디오만’, 나머지는 ‘1080p 동영상’">
  </p>

- **목록 필터**: 날짜 범위, 길이, 언어로 거르고, 라이브 스트림을 빼거나 라이브 스트림만 남기고, 아직 받지 않은 것 중 앞에서부터 몇 개만 받을 수도 있습니다.

  <p>
  <img src="ko/filters-dark.webp" alt="재생목록 질문에서 목록 옵션을 펼친 화면. 길이, 날짜, 조회수, 채널 탭, 유지할 부분">
  </p>
- 각 동영상이 어떤 품질과 형식으로 저장되는지 **다운로드** 옆에 ‘최대 1080p, MP4’처럼 표시됩니다.
- **내 언어로 보는 YouTube 제목**: 재생목록, 채널 또는 검색 결과에서 다운로드할 항목을 고를 때, 업로더가 작성한 제목이 Arroxy에서 사용하는 언어나 ‘설정’에서 선택한 다른 언어로 표시됩니다. 파일에는 원래 제목이 그대로 사용됩니다.
- 이미 받은 것은 다시 다운로드하지 않습니다. 라이브러리에 추가한 폴더의 파일도 태그에 동영상 링크가 있으면 이미 받은 것으로 봅니다.
- 긴 목록은 나누어 불러오며, **더 불러오기**와 **모두 불러오기**로 이어서 볼 수 있습니다. 아주 많은 다운로드를 시작하기 전에는 먼저 묻습니다.

</details>

<details>
<summary><strong><a id="g-explore"></a>🧭 탐색</strong></summary>

- Arroxy 안에서 YouTube나 다른 사이트를 둘러보고, 보고 있는 동영상, 목록, 채널을 내 프로필로 다운로드하세요. **다운로드** 옆의 화살표를 누르면 다른 프로필을 고를 수 있습니다.

  <p>
  <img src="ko/explore-dark.webp" alt="채널의 동영상 페이지를 연 ‘탐색’. 주소 옆에 ‘다운로드’ 버튼이 있고, 페이지 옆 패널에 ‘다운로드’ 화면이 있다">
  </p>

- 페이지에 있는 링크는 마우스 오른쪽 버튼으로 클릭해 다운로드할 수 있습니다.
- 내 다운로드를 페이지 오른쪽이나 왼쪽의 패널에서 보거나, 패널을 페이지 위에 겹쳐 볼 수 있습니다.
- 주소 표시줄에서 웹 주소를 열거나, 직접 고른 검색 엔진으로 검색할 수 있습니다.
- 도구 모음에서 바로 페이지를 25%에서 500%까지 확대하거나 축소할 수 있습니다.
- ‘탐색’의 쿠키를 사이트별로 확인하고 삭제할 수 있습니다.
- **광고 차단**: 클릭 한 번으로 페이지의 광고를 차단합니다(처음에는 꺼져 있음).
- 페이지에서 시작한 다운로드도 Arroxy가 받아 내 폴더에 저장하며, ‘탐색’도 Arroxy의 연결 설정을 따릅니다.
- 시작 페이지에는 가장 자주 다운로드하는 사이트가 나옵니다.

</details>

<details open>
<summary><strong>🌐 사이트</strong></summary>

- [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md)와 [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md)의 지원 목록에 있는 수천 개 사이트에서 쓸 수 있습니다. YouTube, Bandcamp, Bluesky, DeviantArt, Facebook, Imgur, Instagram, Pixiv, Reddit, SoundCloud, TikTok, Tumblr, Vimeo, X는 사이트마다 맞춤으로 처리합니다.
- **동영상과 오디오뿐 아니라 이미지와 게시물까지.** yt-dlp에 gallery-dl이 더해져 이미지 사이트, 갤러리, 소셜 게시물도 다운로드합니다. 한 다운로더가 링크를 읽지 못하면 다른 다운로더가 이어서 시도합니다.
- **사이트별 로그인 설정**: 사이트마다 로그인을 어디에서 가져올지(브라우저 프로필, 쿠키 파일, ‘탐색’), 언제 사용할지(사이트에서 요구할 때만, 더 나은 파일을 받을 수 있을 때도, 모든 다운로드에) 정합니다.

  <p>
  <img src="ko/sites-dark.webp" alt="사이트 3곳을 설정한 ‘사이트’ 화면. YouTube는 ‘탐색’에서 가져온 로그인을 더 나은 파일을 받을 수 있을 때도 사용하고, Instagram에는 ‘이미지’, TikTok에는 ‘공유용’ 프로필이 지정되어 있다">
  </p>
- **Facebook 게시물의 이미지**를 모두 받거나, 사진 한 장을 그 링크로 받을 수 있습니다. 앨범 전체나 프로필 전체는 아직 받을 수 없습니다.
- 웹 페이지에 삽입된 동영상은 그 페이지의 링크를 붙여 넣으면 받을 수 있습니다.
- 링크에서 추적용 부분을 제거합니다.
- 사이트가 거부하면 국가 차단, 복사 방지, 연령 확인, 회원 전용, 삭제됨 등 그 이유를 쉬운 말로 알려 줍니다.

</details>

<details>
<summary><strong><a id="g-profiles"></a>🎛 프로필</strong></summary>

- 기본 제공 프로필에는 동영상용(최고 품질, 4K부터 480p까지, 파일이 더 작은 AV1), TV용, 공유용, 오디오만, 자막만, 스크립트, 이미지, 문서, ‘전체’가 있습니다.

  <p>
  <img src="ko/profiles-dark.webp" alt="링크 추가란의 프로필 선택 메뉴. 동영상용, TV용, 그리고 오디오나 자막 또는 이미지만 받는 프로필이 열로 나뉘어 있다">
  </p>

- **링크마다 알맞은 프로필**: 음악과 팟캐스트는 오디오로, 사진과 그림은 이미지로 받습니다. 사이트에는 직접 지정한 프로필을, 그 밖의 모든 링크에는 평소 쓰는 프로필을 적용합니다. **설정 › 링크별 프로필**에서 어떤 링크에 어떤 프로필이 적용되는지 보고 바꿀 수 있습니다. Arroxy를 1.3 버전이 나오기 전부터 썼다면 이 기능을 그곳에서 켜세요.
- 직접 프로필을 만들고, 그룹으로 묶고, 아이콘을 붙이고, 복사본을 만들 수 있습니다. 기본 제공 프로필은 숨기거나 원래대로 되돌릴 수 있습니다.

  <p>
  <img src="ko/editor-dark.webp" alt="‘프로필’에서 연 ‘1080p 동영상’ 프로필. 다운로드 대상, 최고 품질, 자막, 폴더가 맨 위에 고정되어 있고, 나머지 옵션은 모두 아래 섹션에 있다">
  </p>

- 프로필 아래의 **이번만**에서는 지금 추가하는 것에만 적용할 옵션을 바꿀 수 있고, 프로필은 그대로 유지됩니다.
- 프로필에서 정하지 않은 옵션에는 **내 기본값**이 적용됩니다. 어떤 옵션이든 **매번 확인**으로 설정할 수 있습니다.
- 자주 바꾸는 몇 가지 옵션이 먼저 나오며, 원하는 옵션을 직접 고정할 수도 있습니다. 나머지는 오타가 있어도 검색으로 찾을 수 있습니다.
- 모든 옵션에는 값의 출처가 표시됩니다. 자동, 내 기본값, 프로필, 이 다운로드 중 하나입니다.
- 다운로드의 옵션을 바꾼 다음 그 내용으로 프로필을 업데이트하거나 새 프로필로 저장할 수 있습니다.
- 프로필을 편집해도 대기열에 있는 다운로드는 처음 추가할 때의 옵션을 유지합니다.

</details>

<details open>
<summary><strong><a id="g-files"></a>📁 파일 저장 위치</strong></summary>

- **미디어 서버에 맞춘 파일 정리**: 라이브러리 유형(음악, 팟캐스트, TV 프로그램, 영화, 강좌, 채널 등)을 고르면 다운로드마다 전용 폴더가 생기고 `Artist/Album/03 Title`처럼 유형에 맞는 이름이 붙습니다. 원하면 `.nfo` 정보 파일과 커버도 함께 저장합니다. 라이브러리 유형은 파일이 디스크의 어디에 저장될지만 정합니다. **라이브러리** 페이지에는 유형과 관계없이 모든 파일이 표시됩니다.

  <p>
  <img src="ko/library-dark.webp" alt="라이브러리 유형을 ‘음악’으로 정한 ‘오디오만’ 프로필의 파일 저장 위치. 아티스트 폴더 아래에 앨범별 폴더가 있고, 파일 이름에는 트랙 번호와 곡 제목이 들어가며, 예시로 An artist/An album/03 A track이 표시되어 있다">
  </p>
- 다운로드 종류마다 폴더를 따로 두거나, 모두 한 폴더에 저장할 수 있습니다.
- 파일 이름은 제목, 업로더, 날짜, 해상도, 목록 제목, 목록 내 순서, 프로그램, 시즌, 에피소드 등을 조합해 마음대로 정하고, 채널, 앨범, 프로그램별로 폴더를 나눌 수 있습니다. **먼저 선택**에서 파일 하나의 이름을 직접 정할 수도 있습니다.
- 이미 있는 이름이면 새 이름을 붙이고, 너무 긴 이름은 알맞게 줄입니다.
- 저장할 드라이브가 연결되어 있지 않거나 가득 차면 다운로드가 실패하지 않고 기다립니다.

</details>

<details>
<summary><strong>⏯ 다운로드와 제어</strong></summary>

- 일시 중지, 재개, 지금 시작, 대기열로 되돌리기, 다시 시도, 취소를 할 수 있고, 모든 다운로드를 한꺼번에 일시 중지할 수도 있습니다.
- **링크나 다운로드 수천 개를 한 번에**: 붙여 넣기, 선택, 일시 중지, 재개, 제거를 빠르게 할 수 있습니다. 먼저 불러온 다운로드는 창에 바로 표시되고, 나머지는 그동안 계속 불러옵니다.
- **모든 것을 한 목록에서**: 진행 중인 것, 확인이 필요한 것, 날짜별로 정리된 완료 항목까지 모두 **다운로드**에 있습니다.
- 다운로드를 검색하거나, ‘모두’, ‘확인 필요’, ‘진행 중’, ‘완료됨’, ‘취소됨’으로 나누어 볼 수 있습니다. 사이트, 종류, 종료일로 필터링할 수도 있습니다.
- 카드로 보거나, 넓은 창에서는 표로 볼 수 있습니다. 표에서는 표시할 열을 고르고, 열을 옮기거나 너비를 조절하고, 이름, 상태, 진행률, 크기, 품질, 채널, 사이트, 폴더, 날짜로 정렬할 수 있습니다.
- 세 번째 보기인 **대기 중**: 사이트마다 다음 차례가 어느 다운로드인지, 왜 기다리는지 보여 줍니다. 사이트가 Arroxy의 접근을 거부하면 다운로드 하나가 나머지를 대표해 다시 시도합니다.
- 다운로드를 여러 개 선택해 한 번에 처리하세요. 예를 들어 아직 시작하지 않은 다운로드의 폴더를 한꺼번에 바꿀 수 있습니다.
- 다운로드를 마우스 오른쪽 버튼으로 클릭하면 메뉴가 열립니다. 여러 개를 선택하고 오른쪽 버튼으로 클릭하면 한꺼번에 할 수 있는 작업이 나옵니다.
- 시작하지 않고 추가만 해 둘 수 있습니다.
- 원하는 시간(예: 밤)에 다운로드를 시작하고, 완료되면 컴퓨터가 절전 모드로 들어가게 할 수 있습니다.
- **모든 다운로드에 함께 적용되는 하나의 속도 제한**: 하나만 다운로드할 때는 제한 속도를 모두 사용할 수 있으며, 새 제한은 진행 중인 다운로드를 다시 시작하지 않고도 몇 초 안에 반영됩니다. 일부 스트림과 직접 준비한 yt-dlp나 gallery-dl은 제한을 따르지 않을 수 있습니다.
- 다운로드 하나 또는 재생목록 전체에 별도의 속도 제한을 설정할 수 있습니다.
- 다운로드마다 세부 정보에서 파일, 옵션(기다리는 동안 변경 가능), 단계를 볼 수 있습니다.
- 사이트가 크기를 알려 주면 다운로드가 시작되기 전에도 표에서 정확한 크기를 볼 수 있습니다.
- 남은 시간을 다운로드별로도, 전체로도 볼 수 있습니다.
- 기다릴 때는 항상 이유를 알려 줍니다. 빈 다운로드 슬롯, 연결, 가득 찼거나 연결되지 않은 드라이브, 속도를 늦춰 달라는 사이트의 요청, 로그인 등입니다.
- **기다렸다가 알아서 이어지는 다운로드**: 연결이 돌아오거나 아직 공개되지 않은 동영상이 공개되면 저절로 진행됩니다.
- **사이트에 연결할 수 없나요?** 사이트가 응답하지 않을 때 컴퓨터에서 프록시 앱이 실행 중이면 Arroxy가 해당 다운로드 항목에 그 프록시를 사용할 옵션을 표시합니다. 한 번 누르면 프록시를 통해 사이트에 연결해 보고, 사이트가 응답할 때만 전환합니다.
- 실패하면 알아서 다시 시도하고, 그때마다 더 오래 기다립니다. 하루 동안 같은 식으로 계속 실패하면 멈추고, 같은 사이트의 다른 다운로드가 잘되면 더 일찍 멈춥니다. 얼마나 오래 시도할지는 직접 정할 수 있습니다.
- 같은 이유로 멈춘 다운로드는 한 줄로 묶여 버튼 하나로 모두 처리할 수 있고, 실패한 다운로드는 클릭 한 번으로 다시 시도할 수 있습니다.
- 실패한 다운로드에서 **문제 보고**를 누르면 해당 다운로드가 이미 지정된 피드백 양식이 열립니다. 계정은 필요 없습니다.
- **동시 다운로드 수**, **동시 링크 조회 수**, **동시 변환 수**를 설정할 수 있고, **사이트별 제한**에서는 사이트마다 동시에 진행할 다운로드 수, 링크 간격, 시간당 링크 수를 정할 수 있습니다.

</details>

<details>
<summary><strong><a id="g-finished"></a>✅ 완료된 다운로드</strong></summary>

- 완료된 뒤에도 **다운로드**에 남아, 끝난 날짜별로 표시됩니다. 파일은 [라이브러리](#g-library)에서도 볼 수 있습니다.
- 오늘이나 지난 7일, 지난 30일 동안의 것만 보고, 최신순, 오래된 순, 용량 큰 순, 이름순으로 정렬할 수 있습니다.
- 폴더에서 보기, 파일 열기, 경로나 링크 복사, 사이트에서 열기, 다시 다운로드, 파일을 휴지통으로 이동하기를 할 수 있습니다.
- **이미 다운로드한 파일도 바꿀 수 있습니다.** **다운로드**나 **라이브러리**에 있는 완료된 동영상이나 노래의 **…** 메뉴에는 **구간 자르기**, **오디오 추출**, **변환**(동영상을 H.264, H.265 또는 AV1로)이 있으며, 모두 원본과 같은 폴더에 사본을 만듭니다. **다운로드**에서는 음량을 고르게 맞추거나, MKV에서 MP4로 바꾸는 것처럼 파일 형식을 변경하거나, YouTube 동영상에서 스폰서 구간을 잘라낼 수도 있습니다. 이때는 파일 자체가 바뀌고, 이전 파일은 휴지통으로 이동합니다.

  터미널에서는 `arroxy result list`로 파일 목록을 볼 수 있고, 다음 명령은 그중 한 파일에서 1분만 잘라 사본을 만듭니다: `arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`

  <p>
  <img src="ko/fileMenu-dark.webp" alt="완료된 동영상의 메뉴. ‘구간 자르기’, ‘오디오 추출’, ‘변환’이 있고, ‘이 파일 변경’ 아래에 ‘음량’, ‘파일 형식 변경’, ‘파일에 삽입’, ‘SponsorBlock’이 있다">
  </p>

  <p>
  <img src="ko/fileConvert-dark.webp" alt="완료된 동영상의 ‘변환’ 화면. 동영상 코덱으로 H.265가 선택되어 있고, 사본은 같은 폴더에 저장되며 원래 파일은 그대로 남는다는 안내가 있다">
  </p>

- 완료된 다운로드를 5초 뒤 목록에서 자동으로 제거할 수 있습니다. 파일은 디스크와 라이브러리에 그대로 남습니다.

</details>

<details open>
<summary><strong><a id="g-library"></a>📚 라이브러리</strong></summary>

- **다운로드한 모든 것을 한곳에서**: **다운로드**에서 사라진 지 오래되어도 볼 수 있습니다. 동영상, 노래, 문서는 하나씩, 재생목록, 앨범, 채널은 각각 하나로 묶여 표시되며, 무엇이 들어 있고 무엇이 누락되었는지도 알 수 있습니다. 나머지는 버튼 하나로 받을 수 있습니다.
- 그림이나 표로 볼 수 있고, 종류, 사이트, 기간, 내 폴더, 스크립트가 있는지 없는지로 필터링할 수 있습니다. 제목, 아티스트, 파일로 검색할 수도 있습니다.
- **이미 가지고 있는 폴더**: 필터의 **내 폴더**에서 동영상이나 음악 폴더를 추가하면 그 안의 파일이 다운로드한 항목과 함께 표시됩니다. Arroxy는 폴더 안의 어떤 것도 절대 변경하지 않습니다. 폴더의 파일이 바뀌었으면 **동기화**를 누르세요.
- **항목마다 세부 정보**: 플레이어, 파일, 원래 다운로드와 채널, 포함된 재생목록, 그 항목으로 만든 것을 볼 수 있습니다.
- **라이브러리에서 빼기**를 누르면 다시 넣을 때까지 항목이 보이지 않지만, 파일은 그대로 남습니다. **휴지통으로 이동**은 무엇이 이동하고 무엇이 남는지 먼저 알려 줍니다. 내 폴더의 파일은 항상 남습니다.

</details>

<details open>
<summary><strong><a id="g-player"></a>▶ 플레이어</strong></summary>

- **동영상과 음악을 Arroxy에서 재생하세요.** 멈춘 곳부터 이어집니다. 중간에 멈춘 것은 라이브러리 맨 위에서 기다립니다. 평소 쓰는 플레이어가 더 좋다면 ‘설정’의 **라이브러리 항목을 재생할 곳**에서 바꾸세요.
- 속도는 0.5×에서 4×까지 고를 수 있고, **무음 건너뛰기**를 켜면 조용한 부분을 4×로 재생합니다. 두 설정 모두 재생목록이나 강좌마다 따로 기억합니다.
- 자막은 원하는 크기와 높이로, 어두운 배경을 넣거나 빼고, 더 빨리 또는 더 늦게 나오게 할 수 있습니다. 동영상에 자막이 여러 언어로 있으면 두 언어를 동시에 볼 수도 있습니다.

  <p>
  <img src="ko/player-dark.webp" alt="Arroxy 플레이어에서 1.5×로 재생 중인 그림 강의. 영어와 스페인어 자막이 함께 나오고, 열린 설정에는 ‘무음 건너뛰기’와 자막의 크기, 높이, 배경, 싱크, 두 번째 언어가 있다">
  </p>

- 전체 화면으로 보거나, 페이지 위에 작은 창으로 띄우거나, Arroxy에서 다른 일을 하는 동안 아래쪽 막대에서 오디오만 들을 수 있습니다.
- 재생목록, 앨범, 강좌의 한 항목이 끝나면 다음 항목이 시작됩니다. 다음이 동영상이면 시작하기 전에 취소할 수 있는 시간이 몇 초 있습니다.
- AVI 같은 일부 형식은 Arroxy에서 재생되지 않습니다. 이런 파일은 버튼 하나로 평소 쓰는 플레이어에서 열 수 있습니다.

</details>

<details open>
<summary><strong><a id="g-courses"></a>🎓 강좌와 메모</strong></summary>

- **폴더를 강좌로**: 추가한 폴더 안에 번호가 붙은 동영상이 든 폴더가 있으면 Arroxy가 강좌로 보고, 그 안의 폴더는 섹션으로 봅니다. 잘못 판단했다면 어떤 폴더든 강좌로 만들거나 강좌에서 해제할 수 있습니다.
- **어디까지 시청했는지** 강의별로도, 강좌 전체로도 볼 수 있습니다. **이어서 재생**을 누르면 다음 강의로 넘어갑니다. 강의를 직접 재생함이나 재생 안 함으로 표시할 수도 있습니다.
- PDF, 문서, 압축 파일 등 **강의에 딸린 파일**은 해당하는 강의, 섹션, 강좌와 함께 표시됩니다. PDF는 Arroxy에서 열려 확대하거나 검색할 수 있고, 나머지는 각각의 앱에서 열립니다.
- **순간마다 메모**: 동영상이 재생되는 동안 **메모**를 누르고 적으세요. 원하면 그 순간의 화면 이미지도 함께 저장됩니다. 메모는 동영상 아래에 표시되고, 누르면 그 순간으로 이동합니다.

  <p>
  <img src="ko/note-dark.webp" alt="5:12에서 멈춘 그림 강의 아래에 메모를 쓰는 모습. 그 순간의 화면 이미지를 함께 저장하도록 체크되어 있고, 위에는 강의의 PDF가 있다">
  </p>

- **메모는 내 것입니다**: 동영상마다 Markdown 파일이 하나씩, Obsidian 보관함처럼 직접 고른 폴더에 저장됩니다. Arroxy는 파일 끝에 내용을 추가하기만 하며, 파일에서 직접 고친 내용도 그대로 보여 줍니다.

</details>

<details>
<summary><strong>⌨ 명령줄</strong></summary>

- 링크 추가뿐 아니라 다운로드, 설정, 프로필, 로그인을 모두 다룰 수 있습니다.
- **라이브러리도 다룰 수 있습니다**: `arroxy library list`는 가지고 있는 항목을 보여 주고, `--go-on`을 붙이면 이어서 재생할 항목을 보여 줍니다. `arroxy folder add ~/Movies`는 내 폴더를 추가합니다.
- `arroxy result list --text "<words>"`는 다운로드한 파일의 어디에서 그 말이 나오는지 찾고, `arroxy library note <id> --at 1:23 --text "<your note>"`는 그 순간의 메모를 메모 폴더에 남깁니다.
- `--from`으로 파일이나 파이프에서 링크를 읽고, `--json`으로 스크립트용 출력을 얻습니다.
- 앱과 똑같은 질문에 터미널에서 똑같이 답할 수 있습니다. 도움말은 Arroxy가 실행 중이 아니어도 볼 수 있고, 시작하는 방법도 알려 줍니다.

</details>

<details open>
<summary><strong><a id="g-settings"></a>⚙ 설정과 업데이트</strong></summary>

- 연결 방식은 ‘이 컴퓨터와 동일’, ‘직접 연결’, 프록시(HTTP, HTTPS, SOCKS5) 중에서 고릅니다.
- **취향대로 꾸미세요.** 여덟 가지 테마 중에서 낮과 밤에 쓸 테마를 하나씩 고르고, 강조 색상, 대비, 글꼴, 텍스트 크기도 원하는 대로 바꿀 수 있습니다. Aurora는 어두운 모드에서는 밤하늘의 오로라를, 밝은 모드에서는 햇살 가득한 바다를 보여 줍니다. 어떤 테마에든 유리 효과를 줄 수 있습니다.
- 16개 언어를 지원하며, 따로 고르지 않으면 시스템 언어를 따릅니다. 표시 모드는 ‘밝게’, ‘어둡게’, ‘시스템 설정과 동일’ 중에서 고르고, 텍스트와 컨트롤의 크기도 조절할 수 있습니다.

  <p>
  <img src="ko/themes.webp" alt="일곱 가지 테마로 본 ‘다운로드’ 화면. Aurora는 어두운 모드와 밝은 모드 둘 다, 나머지 여섯 테마는 각각 절반은 어둡게, 절반은 밝게 나와 있다">
  </p>

- 설정을 검색할 수 있고, 이 기기의 설정을 Arroxy의 기본값으로 되돌릴 수 있습니다.
- **Arroxy 초기화**는 선택한 항목(설정, 직접 만든 프로필, 로그인 정보, 다운로드 목록)을 지웁니다. 다운로드한 파일은 유지됩니다.
- **로그 페이지**: 무엇이 실패했고, Arroxy가 무엇을 기다렸고, 어떤 도구를 준비했는지 보여 줍니다. 로그 한 줄을 그대로 게시해도 됩니다. 사이트 이름은 나오지만 제목이나 링크는 나오지 않습니다.
- Arroxy는 한 시간마다 새 버전이 있는지 확인합니다. ‘설정’에서 **업데이트 및 도구**를 열면 즉시 확인합니다.
- 업데이트 전과 후에 새로운 점을 보여 주며, 건너뛴 릴리스의 내용도 포함합니다. 도구는 Arroxy를 새로 설치하지 않아도 업데이트되며, 그때마다 Arroxy의 서명으로 검증합니다.
- **내 도구 사용**: Arroxy가 설치하는 것 대신 직접 준비한 yt-dlp, gallery-dl, FFmpeg를 쓸 수 있습니다.

  <p>
  <img src="ko/tools-dark.webp" alt="‘Arroxy가 사용하는 도구’ 화면. yt-dlp, gallery-dl, FFmpeg마다 ‘내 파일 사용’이 있고, 내 Tumblr 키를 넣는 입력란도 있다">
  </p>

</details>

### 💻 흔한 yt-dlp 래퍼가 아닙니다

다운로드 앱은 대부분 yt-dlp 명령을 대신 입력해 주는 창에 불과합니다. Arroxy는 다릅니다. yt-dlp 명령은 한 번 실행되면 그것으로 끝입니다. Arroxy는 모든 다운로드를 하나의 대기열에 보관하며, 이 대기열은 다시 시작해도 사라지지 않습니다. 앱과 `arroxy` 명령, AI 에이전트가 이 대기열을 함께 씁니다. 사이트에 부담을 주지 않도록 요청 간격을 띄우고, 사이트가 속도를 늦춰 달라고 하면 기다렸다가 알아서 다시 시도합니다. yt-dlp가 읽지 못하는 링크는 gallery-dl에 넘기고, 이미 다운로드한 것도 기억합니다. 실패하면 알아보기 힘든 로그만 잔뜩 보여 주는 대신 이유와 해결 방법을 알려 줍니다. 수많은 명령 옵션을 익히지 않아도 똑같은 수천 개 사이트를 이용할 수 있습니다.

## <a id="install"></a>📥 설치

| 시스템 | 다운로드 |
| --- | --- |
| Windows | [![Windows 설치 프로그램](https://img.shields.io/badge/Windows-설치%20프로그램-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows, 설치 불필요](https://img.shields.io/badge/Windows-무설치-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![macOS, Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![macOS, Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![Linux AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![Linux Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![Linux tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| 체크섬 | [![SHA256 체크섬](https://img.shields.io/badge/SHA256-체크섬-4B5563?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**최신 릴리스의 모든 파일 →**](https://github.com/Arroxy/arroxy/releases/latest)

Windows와 Linux 빌드는 64비트 Intel 및 AMD 프로세서(x64)용입니다.

- **Windows:** 설치 프로그램(Setup)은 Arroxy를 설치합니다. 무설치 버전(`Arroxy-win-x64-Portable.exe`)은 설치 없이 실행되지만, 설정, 로그인, 다운로드 목록은 실행 파일 옆이 아니라 설치 버전과 같은 위치에 저장됩니다. 둘 다 서명되어 있지 않아 처음 실행할 때 Windows가 경고할 수 있습니다. [Windows에서 처음 실행하기](#windows-first-launch)를 참고하세요.
- **macOS:** M 시리즈 Mac은 Apple Silicon, 그 외에는 Intel을 고르세요. 파일을 열고 Arroxy를 응용 프로그램 폴더로 드래그하세요.
- **Linux:** 다음 명령 하나로 AppImage를 설치하고, 메뉴에 등록하고, 릴리스의 체크섬과 대조합니다.

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
  ```

  Flatpak으로 설치하려면:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
  ```

  `curl`이 없다면 그 자리에 `wget -qO-`를 쓰세요.

설치 버전, Mac 앱, AppImage는 스스로 업데이트됩니다. 무설치 버전은 자동으로 업데이트되지 않습니다. 설치 버전으로 전환하거나 새 파일을 다운로드할 수 있습니다. `tar.gz`는 새 버전을 받을 곳을 알려 주고, Flatpak은 `flatpak update`로 업데이트합니다.

**Arroxy 0.7을 쓰고 계셨나요?** 설정, 프로필, 다운로드, ‘탐색’의 로그인 중 무엇을 가져올지 골라 옮길 수 있습니다. 끝나지 않은 다운로드는 일시 중지된 채로 기다리며, 일부 사이트는 다시 로그인해야 합니다. 이전 데이터는 읽기만 하고 바꾸지 않으며, 이전 버전으로 돌아가는 방법도 알려 줍니다.

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 Windows에서 처음 실행하기</strong></summary>

설치 프로그램이나 무설치 버전을 처음 열면 ‘**Windows의 PC 보호**’라는 창이 나타날 수 있습니다. Arroxy의 Windows 빌드는 서명되어 있지 않아 SmartScreen이 게시자를 알 수 없기 때문입니다. 이 창이 떴다고 해서 파일에 문제가 있다는 뜻은 아닙니다. 계속하려면:

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="‘Windows의 PC 보호’ 창. ‘추가 정보’ 링크가 표시되어 있다">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="‘추가 정보’를 클릭한 뒤의 같은 창. ‘실행’ 버튼이 표시되어 있다">
</p>

1. **추가 정보** (More info)를 클릭합니다.
2. **실행** (Run anyway)을 클릭합니다.

**스마트 앱 컨트롤**(Smart App Control)은 더 엄격한 보호 기능으로, 일부 새 Windows 11 PC에서는 이 기능이 켜져 있습니다. 켜져 있으면 Arroxy나 Arroxy에 필요한 도구가 서명되지 않았다는 이유로 Windows가 실행을 거부할 수 있으며, 이때는 **실행** (Run anyway) 버튼도 나오지 않습니다. Arroxy가 이를 우회할 수는 없습니다.

Microsoft Defender가 서명되지 않은 앱을 위협으로 표시할 때도 있습니다. 파일이 제거되었다면 **Windows 보안 › 바이러스 및 위협 방지 › 보호 기록**에서 복원하세요.

Arroxy는 반드시 [릴리스 페이지](https://github.com/Arroxy/arroxy/releases/latest)에서만 다운로드하세요. 다른 곳에서 받은 파일은 삭제하고 릴리스 페이지에서 다시 받으세요.

| | 설치 프로그램(Setup) | 무설치 버전 |
| --- | :---: | :---: |
| 설치 | 예 | 아니요. 어디서나 실행 |
| 자동 업데이트 | 예 | 아니요. 설치 버전이나 새 파일을 제안 |
| 시작 메뉴에 표시 | 예 | 아니요 |
| 제거 | Windows 설정에서 | ‘설정’에서 **로그인할 때 Arroxy 열기**를 끈 다음 파일 삭제 |
| 설정, 로그인, 다운로드 목록 | `%LOCALAPPDATA%\Arroxy Core` | `%LOCALAPPDATA%\Arroxy Core` |
| `arroxy` 명령줄 | 예 | 아니요 |

어느 쪽을 제거해도 설정, 로그인, 다운로드 목록은 이 폴더에 남습니다. 이것까지 지우려면 알림 영역 메뉴에서 **Arroxy 종료**를 선택한 다음 `%LOCALAPPDATA%\Arroxy Core`를 삭제하세요.

다른 PC로 옮기려면 알림 영역 메뉴에서 **Arroxy 종료**를 선택하고 이 폴더를 새 PC의 같은 위치에 복사하세요. 설정과 Arroxy에서 한 로그인이 함께 옮겨집니다. 다운로드 목록과 라이브러리도 옮겨지지만, Arroxy는 드라이브를 구분하므로 새 PC의 드라이브를 다른 드라이브로 봅니다. 그래서 이전 PC에서 받은 다운로드는 파일을 함께 복사해도 연결되지 않은 드라이브에 있는 것으로 표시됩니다.

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 Linux에서 처음 실행하기</strong></summary>

위의 설치 명령을 쓰면 AppImage 준비가 모두 끝납니다. 다운로드한 AppImage를 직접 실행하려면 먼저 실행 권한을 주세요.

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

그래도 열리지 않는다면 시스템에 FUSE(`fuse3`, 대부분의 데스크톱에는 있음)가 없을 수 있습니다. 이럴 때는 마운트하지 않고 실행하세요.

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

한 번 실행하고 나면 Arroxy가 앱 목록에도 표시됩니다. 표시하지 않으려면 ‘설정’에서 **앱 목록에 Arroxy 표시**를 끄세요.

`tar.gz`는 AppImage로 감싸지 않은 같은 앱이며 FUSE가 필요 없습니다. 원하는 곳에 압축을 풀고 실행하세요.

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

Linux 빌드는 x64 전용이므로 Raspberry Pi 같은 ARM 컴퓨터에서는 실행되지 않습니다.

</details>

<details>
<summary><strong><a id="check"></a>🔐 다운로드한 파일 확인(SHA256)</strong></summary>

릴리스마다 [`SHA256SUMS`](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS)에 체크섬이 나와 있어 받은 파일이 빠진 부분 없이 원본 그대로인지 확인할 수 있습니다. 받은 파일에 사용 중인 시스템의 명령을 실행했을 때 나오는 체크섬이 그 목록에서 같은 파일의 줄에 있는 값과 일치해야 합니다.

- Windows: `certutil -hashfile Arroxy-win-x64-Setup.exe SHA256`
- macOS: `shasum -a 256 Arroxy-mac-arm64.dmg`
- Linux: `sha256sum Arroxy-linux-x64.AppImage`

한 번 더 확인하고 싶다면 파일을 [VirusTotal](https://www.virustotal.com)에 업로드해 보세요.

</details>

## <a id="use"></a>🚀 사용 방법

앱에서는 ‘다운로드’의 입력란에 링크를 붙여 넣고 Enter 키를 누르세요. 다운로드가 대기열에 나타나고, 결정이 필요하면 질문이 표시되며, 완료된 뒤에도 대기열에 남아 끝난 날짜 아래에 표시됩니다. 가진 것을 찾고, 재생하고, 정리하려면 **라이브러리**를 여세요.

<p>
<img src="ko/downloads-dark.webp" alt="‘다운로드’ 화면. 링크를 붙여 넣는 입력란, 옵션 선택을 기다리는 재생목록, 동영상 60개 중 14개가 완료된 재생목록, 진행 중인 다른 다운로드 2개와 대기 중인 다운로드 2개, 그리고 ‘오늘’ 아래에 완료된 다운로드">
</p>

<p>
<img src="ko/done-dark.webp" alt="‘다운로드’ 화면에서 완료된 항목만 표시한 모습. 오늘 완료된 다운로드 4개가 있고, 그중 하나의 메뉴가 열려 ‘폴더에서 보기’가 보인다">
</p>

<p>
<img src="ko/table-dark.webp" alt="같은 다운로드를 표로 표시한 모습. 다운로드마다 상태, 크기, 채널, 완료 시각이 나와 있다">
</p>

터미널에서도 똑같이 할 수 있습니다. Windows에서는 PowerShell이나 명령 프롬프트를, macOS와 Linux에서는 아무 셸이나 사용하세요.

| 명령 | 하는 일 |
| --- | --- |
| `arroxy add "<link>"` | 다운로드하고 끝날 때까지 진행 상황 보기 |
| `arroxy plan --look-up "<link>"` | 다운로드하지 않고 내용 확인 |
| `arroxy task list` | 내 다운로드 목록 보기 |
| `arroxy library list` | 완료된 다운로드와 내 폴더에 있는 항목 목록 보기 |
| `arroxy --help` | 그 밖의 모든 명령 보기 |

따옴표는 빼지 마세요. 많은 링크에 들어 있는 `&`는 터미널에서 특별한 의미를 갖습니다.

`arroxy` 명령은 Windows 설치 프로그램, Linux 설치 스크립트, Homebrew Cask로 설치할 때 추가되고, Mac 앱과 `tar.gz`에서는 처음 실행할 때 추가됩니다. 그런 다음 터미널을 새로 여세요. Linux에서 그래도 명령을 찾을 수 없으면 로그아웃했다가 다시 로그인하세요. 무설치 버전, Flatpak, 직접 다운로드한 AppImage에서는 추가되지 않습니다.

## <a id="agent"></a>🤖 AI 에이전트에게 부탁하기

에이전트는 Windows, macOS, Linux에서 Arroxy를 사용할 수 있습니다.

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
<kbd>+ MCP를 지원하는 모든 앱</kbd>
</p>

- **Claude Code**, **Codex** 등 코딩 에이전트: 다음 한 줄을 에이전트에 붙여 넣으세요. 에이전트가 알아서 Arroxy를 추가하고 에이전트를 다시 시작해야 하는지 알려 주거나, 먼저 Arroxy를 설치 또는 업데이트해 달라고 요청합니다.

  ```text
  Arroxy에 연결하세요. `arroxy agents prompt` 명령을 실행하고 출력되는 내용을 따르세요. 명령을 찾을 수 없으면 `~/.local/bin/arroxy agents prompt` 명령을 실행해 보세요. 둘 다 되지 않으면 arroxy.com에서 Arroxy를 설치하거나 업데이트하고 한 번 연 다음 이 에이전트를 다시 시작하라고 저에게 알려 주세요.
  ```

  Flatpak이나 직접 다운로드한 AppImage는 `arroxy` 명령을 추가하지 않으므로, 대신 Arroxy의 **에이전트**에서 **프롬프트 복사**를 클릭하고 그 내용을 붙여 넣으세요.
- **Claude Desktop**(Windows, macOS), **VS Code**, **VSCodium**, **LM Studio**, **Grok Build**, **Kiro**: Arroxy에서 **에이전트**를 열고 해당 앱의 버튼을 클릭하세요. 앱이 열리고, Arroxy를 추가하기 전에 먼저 확인을 요청합니다.

<p>
<img src="ko/agents-dark.webp" alt="‘에이전트’ 화면. Claude Desktop, Grok Build, VS Code, VSCodium, LM Studio, Kiro 버튼이 하나씩 있고, Claude Code나 Codex 같은 코딩 에이전트를 위한 ‘프롬프트 복사’가 있다">
</p>

이제 평소 말하듯 부탁하면 됩니다. 예를 들면:

- “이 재생목록을 MP3로 다운로드해 줘. 최신 10개만: `<link>`”
- “어떤 다운로드가 실패했어? 이유는? 지금 하면 될 만한 건 다시 시도해 줘.”
- “내가 다시 시작하라고 할 때까지 다운로드를 모두 일시 중지해 줘.”
- “내 영화 폴더를 라이브러리에 표시해 주고, 그림 강좌에서 다음에 볼 강의가 뭔지 알려 줘.”
- “내 동영상 중에 원근법 얘기가 나오는 게 뭐야? 몇 분쯤에 나와?”

Arroxy를 열어 둘 필요는 없습니다. 에이전트가 처음 요청하면 창을 띄우지 않고 시작됩니다(Flatpak에서는 Arroxy를 먼저 열어 두세요). Windows 무설치 버전은 연결할 수 없으니 설치 프로그램을 사용하세요. 삭제는 별도 단계라 에이전트 앱이 매번 삭제할지 먼저 물어볼 수 있습니다. 또한 에이전트는 프록시를 통한 연결처럼 Arroxy의 연결 방식을 변경하거나, Arroxy에서 쓰는 yt-dlp, gallery-dl 또는 FFmpeg를 컴퓨터에서 찾은 것으로 바꾸기 전에도 먼저 묻습니다.

**직접 추가하기**: MCP를 지원하는 다른 앱에서는 앱 설정의 MCP 서버에 다음 내용을 넣으세요. `you`라고 된 곳에는 내 사용자 이름을 적으세요. 내 설치 환경에 맞는 정확한 항목은 **에이전트**에 표시됩니다.

**VSCodium**에서는 Cline이나 Roo Code처럼 사용 중인 에이전트 확장 프로그램을 연결하세요. MCP 서버 목록은 확장 프로그램마다 따로 있습니다. [Claude Code와 Codex용 한 줄](#agent)을 확장 프로그램에 붙여 넣거나, 확장 프로그램의 MCP 설정에 다음 내용을 넣으세요.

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

무설치 버전은 실행할 때마다 새 폴더에 압축을 풀기 때문에 설정에 넣을 항목이 없습니다. 대신 설치 프로그램을 사용하세요.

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

설치 스크립트로 설치한 경우(AppImage를 직접 다운로드했다면 아래 블록의 마지막 경로를 그 파일의 경로로 바꾸세요):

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

Flatpak의 경우(에이전트가 사용하기 전에 Arroxy를 먼저 열어 두세요):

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

`tar.gz`의 경우(처음 한 번 실행한 뒤):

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

<sub>맨 위 이미지에 나오는 영화: <a href="https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0">Singularity © Blender Studio, CC BY-SA</a> · <a href="https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95">Spring © Blender Foundation, CC BY</a> · <a href="https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96">Cosmos Laundromat © Blender Foundation, CC BY</a></sub>

## <a id="privacy"></a>🔒 개인정보 보호

Arroxy에는 회원 가입이 없으며 다운로드, 재생 기록을 포함한 라이브러리, 프로필, 로그인은 내 컴퓨터에 보관됩니다. 익명 사용 현황 보고를 보내는데, 법에서 동의를 요구하는 곳에서는 먼저 묻고 그 밖의 곳에서는 켜져 있습니다. 보고는 언제든 끌 수 있습니다. 보고에는 Arroxy의 버전, 설치 방법과 시기, 사용자의 시스템과 언어, 사이트별 다운로드 성공 빈도와 일부 다운로드가 실패한 이유, 로그인 여부, 사이트가 어떻게 응답했는지, 사이트가 요구한 것을 Arroxy가 가지고 있었는지, 도구 준비 결과가 담깁니다. 사용 방식도 이름만 담깁니다: 사용한 기능과 버튼(명령줄과 AI 에이전트 앱 포함), 다운로드한 것이 동영상인지 오디오인지 이미지인지 다른 파일인지(다른 파일은 ZIP, PDF 같은 형식도 담기지만 파일 이름은 절대 담기지 않음), 변경한 설정, 그리고 GitHub에서 별표를 달거나 피드백을 보내 달라는 등의 Arroxy 요청이 표시되었는지와 이에 동의했는지입니다. 링크, 파일, 로그인 정보, 설정값은 보고에 절대 담기지 않습니다. 저희 서버는 사용자의 국가도 집계합니다. 피드백은 ‘보내기’를 누를 때만 전송되며, 어떤 내용이 전송되는지 양식에 그대로 표시됩니다. 진단 정보를 끄지 않으면 여기에 Arroxy 로그의 마지막 부분도 포함됩니다. 피드백에 링크를 추가하기 전에는 먼저 동의를 구합니다. SponsorBlock을 켜거나 이미 있는 동영상에 사용하면 Arroxy가 SponsorBlock 서버에 소수의 YouTube 동영상 정보를 묶어서 요청한 뒤 그중에서 해당 동영상을 직접 골라냅니다. 따라서 어떤 동영상인지는 SponsorBlock 서버에 전달되지 않지만, 사용자의 IP 주소는 전달됩니다. ‘가사’를 켜거나 노래 한 곡의 가사를 가져오면 그 노래의 제목, 아티스트, 길이와 사용자의 IP 주소가 lrclib.net에 전달됩니다.

## <a id="help"></a>💬 도움말 및 피드백

문제가 있거나 아쉬운 기능이 있나요? 앱 사이드바의 **피드백**을 이용하거나, [이슈를 등록](https://github.com/Arroxy/arroxy/issues)하거나, [Discord](https://discord.gg/ueGvXwQH8y)에서 물어보세요. 어떤 시스템을 쓰는지, 무엇을 했는지도 함께 적어 주세요.

후원은 선택 사항입니다. [DONATE.md](../../DONATE.md)를 참고하세요.

## <a id="contributing"></a>🤝 기여하기

[CONTRIBUTING.md](../../CONTRIBUTING.md)에는 Arroxy가 어떻게 만들어졌는지와 모든 변경이 따르는 규칙이 있습니다. [GLOSSARY.md](../../GLOSSARY.md)에는 용어가, [DESIGN.md](../../DESIGN.md)에는 화면 디자인이 정리되어 있습니다.

## <a id="terms"></a>📜 이용 조건

Arroxy는 사용자가 지정한 것을 다운로드합니다. 다운로드할 권리가 있는 콘텐츠를 위한 앱입니다. 본인 소유의 콘텐츠, 누구나 복사할 수 있는 콘텐츠, 그리고 권리자나 사이트 또는 법에서 다운로드를 허용하는 콘텐츠가 이에 해당합니다. 그 밖의 용도로는 사용하지 마시고, 권리가 없는 것을 공유하거나 판매하지 마세요.

다운로드하는 내용과 그 사용에 대한 책임, 그리고 각 사이트의 약관 및 거주 지역의 법률을 지킬 책임은 사용자에게 있습니다. 스크립트나 AI 에이전트가 대신 추가한 다운로드도 마찬가지입니다. Arroxy는 사용자에게 어떤 콘텐츠를 다운로드할 권리가 있는지 알 수 없습니다.

Arroxy는 자유 소프트웨어이며 보증 없이 제공됩니다. 법이 허용하는 범위에서, 개발자는 사용자가 Arroxy를 어떻게 사용하는지에 대해 법적 책임을 지지 않습니다. 전체 내용은 [라이선스](../../LICENSE)(AGPL 제15조~제17조)에 나와 있습니다.

창에서 첫 다운로드를 하기 전에 Arroxy가 이 내용을 짧게 보여 주고 **이해했습니다**를 눌러 달라고 요청합니다. 누르기 전까지 창에서 추가한 다운로드는 대기합니다. 버전 1.4.1부터는 터미널, 스크립트, 서버 또는 AI 에이전트에서 추가한 다운로드는 바로 시작되며, 이 이용 조건을 알리는 짧은 안내가 한 번만 표시됩니다. 1.4.0에서는 먼저 Arroxy가 실행되는 환경에 `ARROXY_TERMS=understood`를 설정하세요. `arroxy terms`를 실행하면 터미널에서 내용을 볼 수 있습니다.

Arroxy는 [yt-dlp](https://github.com/yt-dlp/yt-dlp), [gallery-dl](https://github.com/mikf/gallery-dl), [FFmpeg](https://ffmpeg.org)를 기반으로 만들어졌습니다. 이름 목록에 맞는 동영상을 찾는 방식은 [spotDL](https://github.com/spotDL/spotify-downloader)의 아이디어를 참고했지만, 코드는 전혀 가져오지 않았습니다.

## <a id="licence"></a>⚖ 라이선스

[GNU AGPL v3 이상](../../LICENSE).

## <a id="star-history"></a>⭐ 스타 수 추이

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="첫날부터 오늘까지 Arroxy가 GitHub에서 받은 스타 수를 보여 주는 꺾은선 그래프">
  </picture>
</a>
