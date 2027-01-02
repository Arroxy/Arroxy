<!-- Translated from README.md at 130f3fd38927a2113f59fbe2653fc7b0194ed1d8. -->

<div align="center">

<img src="../../build/banners/tr-17cf751500.jpg" alt="Arroxy. Bağlantı yapıştırın ya da gezinin. Önde yapıştırılmış bir bağlantı, “İndir” düğmesi ve videonun 8K'ya kadar kalite seçenekleri var. Arkada bir kanalın sayfası Keşfet'te açık" width="1200">

# Arroxy

YouTube ve binlerce başka site için ücretsiz ve açık kaynaklı indirici. Yerleşik tarayıcısı ve komut satırı var. Windows, macOS ve Linux için.

Reklam yok, hesap yok, ücretli sürüm yok, kullanım sınırı yok.

**Bağlantı yapıştırın ya da yapay zekâ ajanınızdan isteyin:** Claude, Codex, VS Code, LM Studio ve diğerleri. [Ajanınızı bir dakikada bağlayın →](#agent)

[**↓ Arroxy'yi yükleyin**](#install) &nbsp;·&nbsp; [**Web sitesi**](https://arroxy.com)

<p>
<a href="#agent"><img src="tr/way-ask-dark.webp" alt="Yapay zekâ ajanlarıyla çalışır: Claude, Codex, VS Code ve LM Studio. Üç filmi indirme isteği ve Arroxy filmleri indirince ajanın verdiği yanıt" width="462"></a>
<a href="#use"><img src="tr/way-paste-dark.webp" alt="Bağlantı yapıştırın: Arroxy'de bir video bağlantısı, 1080p'den 8K'ya kadar çözünürlük seçenekleri ve her seçenek için dosya boyutu" width="368"></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Yapay%20zekâ%20ajanlarıyla%20çalışır-30363d?style=flat" alt="Yapay zekâ ajanlarıyla çalışır" height="22">
  <img src="https://img.shields.io/badge/Yerleşik%20tarayıcı-30363d?style=flat" alt="Yerleşik tarayıcı" height="22">
  <img src="https://img.shields.io/badge/Hesaplarınızla%20oturum%20açma-30363d?style=flat" alt="Hesaplarınızla oturum açma" height="22">
  <img src="https://img.shields.io/badge/8K'ya%20kadar-30363d?style=flat" alt="8K'ya kadar" height="22">
  <img src="https://img.shields.io/badge/60%20fps-30363d?style=flat" alt="60 fps" height="22">
  <img src="https://img.shields.io/badge/HDR-30363d?style=flat" alt="HDR" height="22">
  <img src="https://img.shields.io/badge/Dolby%20ses-30363d?style=flat" alt="Dolby ses" height="22">
  <img src="https://img.shields.io/badge/Videonun%20bir%20parçası-30363d?style=flat" alt="Videonun bir parçası" height="22">
  <img src="https://img.shields.io/badge/Oynatma%20listeleri%20ve%20kanallar-30363d?style=flat" alt="Oynatma listeleri ve kanallar" height="22">
  <img src="https://img.shields.io/badge/Shorts-30363d?style=flat" alt="Shorts" height="22">
  <img src="https://img.shields.io/badge/MP3-30363d?style=flat" alt="MP3" height="22">
  <img src="https://img.shields.io/badge/Altyazı-30363d?style=flat" alt="Altyazı" height="22">
  <img src="https://img.shields.io/badge/Kitaplık%20ve%20oynatıcı-30363d?style=flat" alt="Kitaplık ve oynatıcı" height="22">
  <img src="https://img.shields.io/badge/SponsorBlock-30363d?style=flat" alt="SponsorBlock" height="22">
  <img src="https://img.shields.io/badge/Komut%20satırı-30363d?style=flat" alt="Komut satırı" height="22">
  <img src="https://img.shields.io/badge/Binlerce%20site-30363d?style=flat" alt="Binlerce site" height="22">
</p>

**Diğer diller:** [Deutsch](README.de.md) · [English](../../README.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Nederlands](README.nl.md) · [Polski](README.pl.md) · [Português (Brasil)](README.pt.md) · **Türkçe** · [العربية](README.ar.md) · [Русский](README.ru.md) · [Українська](README.uk.md) · [简体中文](README.zh.md) · [繁體中文](README.zh-Hant.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

[Windows'ta ilk açılış](#windows-first-launch) · [Linux'ta ilk açılış](#linux-first-launch) · [İndirdiğiniz dosyayı doğrulayın](#check)

[![Sürüm](https://img.shields.io/github/v/release/Arroxy/arroxy?label=Sürüm&color=blueviolet)](https://github.com/Arroxy/arroxy/releases/latest) [![Lisans](https://img.shields.io/badge/lisans-AGPL--3.0--or--later-blue)](../../LICENSE) ![Diller](https://img.shields.io/badge/diller-16-blue)

[![Discord topluluğuna katılın](https://img.shields.io/badge/Discord%20topluluğuna%20katılın-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/ueGvXwQH8y)
[![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/arroxy_app)

Arroxy size zaman kazandırıyorsa bir ⭐ başkalarının da onu bulmasına yardımcı olur.

</div>

[yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) ve [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) listelerindeki her siteden video, müzik ve daha fazlası; ayrıca doğrudan bağlantısı olan her dosya. Bağlantıyı yapıştırıp doğru dosyayı alın ya da uygulamanın içinde gezinip bulunduğunuz sayfayı indirin.

## İçindekiler

- [✨ Neler yapabilirsiniz?](#features)
- [🧰 Yapabildiği her şey](#everything)
- [📥 Yükleme](#install)
- [🚀 Kullanım](#use)
- [🤖 Yapay zekâ ajanınızdan isteyin](#agent)
- [🔒 Gizlilik](#privacy)
- [💬 Yardım ve geri bildirim](#help)
- [🤝 Katkıda bulunma](#contributing)
- [📜 Koşullar](#terms)
- [⚖ Lisans](#licence)
- [⭐ Yıldız geçmişi](#star-history)

## <a id="features"></a>✨ Neler yapabilirsiniz?

**Bağlantıyı yapıştırın, dosyayı alın.** Arroxy sizin yerinize makul seçimler yapar; gündelik bir indirmede hiçbir şey ayarlamanız gerekmez. İstediğinizde de her seçenek bir tık uzağınızda.

<p>
<img src="tr/paste-dark.webp" alt="Yapıştırılmış bir bağlantı, “İndir” düğmesi ve profili; yanında videonun 8K'ya kadar kalite seçenekleri, altında süren ve tamamlanan indirmeler">
</p>

<table>
<tr>
<td width="50%">
<h3>Oynatma listeleri ve kanallar</h3>
<p>Bir oynatma listesinin veya kanalın tamamını ya da yalnızca seçtiğiniz videoları indirin. İsterseniz bazı videolara farklı bir profil atayın.</p>
<p><a href="#g-lists">Oynatma listeleri</a> →</p>
</td>
<td width="50%">
<img src="tr/tableList-dark.webp" alt="Bazı videoları farklı profille indirilen bir oynatma listesi: ilk ders “4K video”, iki ders “Yalnızca ses”, kalanlar “1080p video”">
</td>
</tr>
<tr>
<td width="50%">
<h3>8K'ya kadar her kalite</h3>
<p>Videonun sunduğu tüm SDR ve HDR kalite seçeneklerini dosya boyutlarıyla birlikte görün. İsterseniz seçimi profilinize bırakın, isterseniz kendiniz yapın.</p>
<p><a href="#g-quality">Kalite</a> · <a href="#g-sound">Ses</a> →</p>
</td>
<td width="50%">
<img src="tr/tableQuality-dark.webp" alt="Kalitesini soran bir indirme: sitenin sunduğu tüm boyutlar çözünürlüğe ve kodeğe göre, SDR ve HDR olarak; profilinizin seçimi işaretli">
</td>
</tr>
<tr>
<td width="50%">
<h3>İstediğiniz ses, istediğiniz altyazı</h3>
<p>Sesin dilini, ardından Dolby veya standart sesi seçin. İsterseniz yalnızca sesi MP3 olarak kaydedin. Videonun sunduğu tüm altyazı dilleri arasından seçim yapabilirsiniz.</p>
<p><a href="#g-sound">Ses</a> · <a href="#g-extras">Altyazılar</a> →</p>
</td>
<td width="50%">
<img src="tr/tableSound-dark.webp" alt="Hangi sesin indirileceğini soran bir indirme: yedi dilde ses (orijinali İngilizce), her parçanın bit hızı ve boyutu, ayrıca on iki dilde insanların yazdığı altyazılar">
</td>
</tr>
<tr>
<td width="50%">
<h3>Uygulamanın içinde gezinin</h3>
<p>Keşfet, uygulamanın yerleşik tarayıcısıdır. Bir sayfayı açıp içeriğini tek tıkla indirin. İndirmeleriniz sayfanın yanında görünür.</p>
<p><a href="#g-explore">Keşfet</a> →</p>
</td>
<td width="50%">
<img src="tr/tableExplore-dark.webp" alt="Bir kanalın videolar sayfasında Keşfet, adresin yanında “İndir” düğmesi, sayfanın yanındaki panelde “İndirmeler”">
</td>
</tr>
<tr>
<td width="50%">
<h3>Elinizdeki her şey Kitaplıkta</h3>
<p>İndirdiğiniz her şey, zaten elinizde olan video ve müzik klasörleriyle birlikte tek bir yerde. Aradığınızı filtrelerle bulun, Arroxy'de oynatın ve kaldığınız yerden devam edin.</p>
<p><a href="#g-library">Kitaplık</a> · <a href="#g-player">Oynatıcı</a> →</p>
</td>
<td width="50%">
<img src="tr/tableShelf-dark.webp" alt="Kitaplık: küçük resimler hâlinde bir albüm, filmler, aile videoları ve bir kurs; üstlerinde devam edilecek bir kurs ve bir video, yanlarında bir sütunda filtreler">
</td>
</tr>
<tr>
<td width="50%">
<h3>Kurslar ve notlar</h3>
<p>Numaralı derslerden oluşan bir klasör; bölümleri, PDF'leri ve izledikleriniz görünecek şekilde kurs olarak gösterilir. Videonun istediğiniz anında not yazın: notunuz, kendi klasörünüzdeki bir Markdown dosyasında saklanır.</p>
<p><a href="#g-courses">Kurslar ve notlar</a> →</p>
</td>
<td width="50%">
<img src="tr/tableCourse-dark.webp" alt="Kitaplıkta bir resim kursu: üç bölüme ayrılmış dersler, sekiz dersin dördü izlenmiş, PDF olarak bir malzeme listesi ve “Devam et” düğmesi">
</td>
</tr>
<tr>
<td width="50%">
<h3>Videonun bir parçası</h3>
<p>Zaman çizelgesinde bölümleri seçin veya başlangıç ve bitiş zamanlarını yazın.</p>
<p><a href="#g-extras">Video parçaları ve altyazılar</a> →</p>
</td>
<td width="50%">
<img src="tr/tablePart-dark.webp" alt="Hangi parçanın indirileceğini soran bir çizim kursu: zaman çizelgesinde ve listede bölümleri, ayrıca başlangıç ve bitiş zamanı alanları">
</td>
</tr>
<tr>
<td width="50%">
<h3>Profiller</h3>
<p>Video veya yalnızca ses, kalite, biçim ve klasör gibi indirme tercihlerinizi kaydedin. Ardından her indirme için profil seçin ya da seçimi bağlantıya göre Arroxy yapsın.</p>
<p><a href="#g-profiles">Profiller</a> →</p>
</td>
<td width="50%">
<img src="tr/tableProfiles-dark.webp" alt="Profiller ekranında “1080p video” profili: ne indirileceği, en yüksek kalite, altyazılar ve klasör üste sabitlenmiş, diğer tüm seçenekler alttaki bölümlerde">
</td>
</tr>
<tr>
<td width="50%">
<h3>Medya sunucunuza göre düzenlenmiş dosyalar</h3>
<p>“Müzik” veya “Diziler ve programlar” gibi bir kitaplık türü seçin; her indirme doğru adla doğru klasöre yerleşir.</p>
<p><a href="#g-files">Dosyaların konumu</a> →</p>
</td>
<td width="50%">
<img src="tr/tableLibrary-dark.webp" alt="Kitaplık türü “Müzik” olduğunda “Yalnızca ses” profili, dosyaları sanatçı klasörünün altında albümün adını taşıyan bir klasöre kaydeder. Dosya adları parça numarasıyla başlar">
</td>
</tr>
<tr>
<td width="50%">
<h3>İndirdiğiniz dosyaları değiştirin</h3>
<p><strong>İndirmeler</strong> veya <strong>Kitaplık</strong> ekranında, indirdiğiniz bir videonun <strong>…</strong> menüsünden videoyu kırpabilir, sesini ayıklayabilir veya videoyu dönüştürebilirsiniz.</p>
<p><a href="#g-finished">Tamamlanan indirmeler</a> →</p>
</td>
<td width="50%">
<img src="tr/fileConvert-dark.webp" alt="İndirmesi tamamlanan bir video için “Dönüştür”: video kodeği olarak H.265 seçili ve kopyanın dosyanın yanına kaydedileceğini, dosyanın ise olduğu gibi kalacağını belirten bir not var">
</td>
</tr>
<tr>
<td width="50%">
<h3>Her uygulamadan indirin</h3>
<p>Bir bağlantıyı kopyalayıp Ctrl+Shift+D'ye (Mac'te ⇧⌘D) basın. Arroxy, penceresini açmadan indirir.</p>
<p><a href="#g-daily">Günlük kullanım</a> →</p>
</td>
<td width="50%">
<img src="tr/tableHotkey-dark.webp" alt="İndirme kısayolu, Windows ve Linux'ta Ctrl+Shift+D, macOS'te Shift+Cmd+D; altında İndirmeler ekranında bu kısayolla başlatılan indirme">
</td>
</tr>
<tr>
<td width="50%">
<h3>Yapay zekâ ajanınızdan isteyin</h3>
<p>Ne istediğinizi Claude, Codex veya başka bir ajana kendi sözlerinizle söyleyin: Arroxy ile indirir ve her indirmeyi dosyası hazır olana kadar takip eder.</p>
<p><a href="#agent">Ajanınızı bir dakikada bağlayın</a> →</p>
</td>
<td width="50%">
<img src="tr/agents-dark.webp" alt="Ajanlar ekranı: Claude Desktop, Grok Build, VS Code, VSCodium, LM Studio ve Kiro için birer düğme, Claude Code ve Codex gibi kodlama ajanları için de “İstemi kopyala” düğmesi">
</td>
</tr>
<tr>
<td width="50%">
<h3>Görünümü siz belirleyin</h3>
<p>Aurora'nın kuzey ışıklarından cam efektine uzanan sekiz tema arasından gündüz ve gece için birer tema seçin. Vurgu rengini ve yazı tipini de siz belirleyin.</p>
<p><a href="#g-settings">Ayarlar</a> →</p>
</td>
<td width="50%">
<img src="tr/themes.webp" alt="İndirmeler ekranı yedi temada: Aurora'nın koyu ve açık hâli ile her birinin yarısı koyu, yarısı açık gösterilen altı tema daha">
</td>
</tr>
</table>

Dahası da var:

- **Bir kez oturum açın**; özel videolar gibi hesabınızın görebildiği her şeyi indirin. Arroxy oturumu kullandığınız bir tarayıcıdan, bir çerez dosyasından veya Keşfet'ten alabilir. Siteler çok indirme yapan bir hesabı kısıtlayabilir veya yasaklayabilir.
- **Dilediğiniz dosyayı kaydedin.** Doğrudan bir disk görüntüsüne, uygulamaya, arşive veya belgeye giden bir bağlantı yapıştırın; Arroxy dosyayı olduğu gibi ve kendi adıyla kaydeder. Bağlantı indirmenin ortasında çalışmaz olursa Arroxy indirdiği kısmı saklar: Aynı dosya için yeni bir bağlantı verdiğinizde Arroxy indirmeye kaldığı yerden devam eder. Site indirmeyi sürdürmeye izin vermiyorsa yeni bağlantıyla baştan başlar.
- **Söyleneni bulun.** **Transkriptler** ekranı videolarınızda söylenenler içinde arama yapar; metni videonun yanında okursunuz.
- **Kontrol sizde olsun.** İndirmeleri duraklatın, devam ettirin, yeniden deneyin. Karar vermeniz gerektiğinde Arroxy sorar ve yanıtınızı bekler.
- **Komut satırından kullanın**: bir betikten veya yapay zekâ ajanının terminalinden, uygulamadakiyle aynı indirmeler ve aynı seçeneklerle.

## <a id="everything"></a>🧰 Yapabildiği her şey

<details open>
<summary><strong><a id="g-daily"></a>⚡ Günlük kullanım</strong></summary>

- **Her uygulamadan indirin.** Bir bağlantıyı kopyalayıp Ctrl+Shift+D'ye (Mac'te ⇧⌘D) basın: Arroxy, penceresini açmadan indirir. Tuşları değiştirebilirsiniz. Masaüstünüz böyle bir kısayola izin vermiyorsa bağlantıyı Arroxy'ye yapıştırın.

  <p>
  <img src="tr/hotkey-dark.webp" alt="İndirme kısayolu, Windows ve Linux'ta Ctrl+Shift+D, macOS'te Shift+Cmd+D; yanında İndirmeler ekranında bu kısayolla başlatılan indirme">
  </p>

- **Kopyalanan bağlantılar sizi bekler.** Başka bir uygulamada kopyaladığınız bağlantı, yeni indirme kutusuna sorgulanmaya hazır olarak eklenir; istemezseniz “Geri al” ile kaldırabilirsiniz.
- **Pencerenin herhangi bir yerine yapıştırın**: Ctrl+V (Mac'te ⌘V) yeter. **Birden çok bağlantı** ekranına herhangi bir metni yapıştırabilir ya da `.txt`, `.csv`, `.html` veya yer işareti dosyası bırakabilirsiniz: bağlantılar siteye göre gruplanır, istemediklerinizin işaretini kaldırırsınız.
- **Pencere kapalıyken de çalışır**: masaüstünüzde varsa bildirim alanında (Mac'te menü çubuğunda) kalır. İsterseniz oturum açtığınızda da başlar.
- **Çıkışta veya güncellemede hiçbir şey kaybolmaz**: indirmeler duraklatılır, bir sonraki açılışta devam eder.
- **Bildirimler**, bir indirme sizi beklediğinde haber verir.

</details>

<details open>
<summary><strong><a id="g-quality"></a>🎞 Kalite ve biçimler</strong></summary>

- En yüksek kare hızıyla 8K'ya kadar, tercih ederseniz HDR olarak.
- **Kaliteyi seçin**: videonun sunduğu tüm boyutlar çözünürlüğe ve kodeğe göre, SDR ve HDR olarak listelenir, profilinizin seçimi işaretlenir. **Neden bu seçildi?** ise bu seçimi neyin belirlediğini gösterir.

  <p>
  <img src="tr/quality-dark.webp" alt="Kalitesini soran bir indirme: sitenin sunduğu tüm boyutlar çözünürlüğe ve kodeğe göre, SDR ve HDR olarak; profilinizin seçimi işaretli">
  </p>

- MP4, MKV veya WebM; site o kodeği sunuyorsa dönüştürme yapılmaz.
- **Sitede olmasa bile istediğiniz kodek**: AV1, VP9, H.264 veya H.265'i seçip **Sitede yoksa dönüştür** seçeneğini açın; Arroxy indirmeden sonra H.264, H.265 veya AV1'e dönüştürür, mümkünse ekran kartınızda. TV'ler ve paylaşım için olan profiller bunu zaten yapar.

  **Tek bir video için, “Önce seç” ekranında:** bir kodek seçip dönüştürme kutusunu işaretleyin; sitede o kodekle bulunmayan her boyutta Arroxy'nin hangi kodekten dönüştüreceği yazar.

  <p>
  <img src="tr/convert-dark.webp" alt="Tek bir videonun seçenekleri: H.265 seçili, “Sitede yoksa H.265 kodeğine dönüştür” kutusu işaretli; her boyut bir H.265 dosyası ve kartında “kaynak: AV1, dönüştürülür” veya “kaynak: VP9, dönüştürülür” yazıyor">
  </p>

  <details>
  <summary><strong>Bir kez ayarlayın: profilde veya Ayarlar'da</strong></summary>

  **Profilde:** o profille yapılan her indirme için.

  <p>
  <img src="tr/codec-dark.webp" alt="“1080p video” profilinin görüntü seçenekleri: video kodeği olarak H.265 seçili, “Sitede yoksa dönüştür” açık, altında dönüştürme kalitesi ve hızı">
  </p>

  **Ayarlar › Video ve ses bölümünde:** profili aksini belirtmedikçe her indirme için.

  <p>
  <img src="tr/encoding-dark.webp" alt="Ayarlar'ın Video ve ses bölümünde tüm indirmeler için görüntü seçenekleri: video kodeği olarak H.265 seçili, “Sitede yoksa dönüştür” açık, altında dönüştürme kalitesi ve hızı">
  </p>

  </details>
- **İstediğiniz en yüksek kare hızı**: bir sitede yalnızca daha yükseği varsa Arroxy bunu sizin seçtiğiniz hıza düşürebilir; hem yeni hem de tamamlanmış indirmelerde.
- Sade sözcüklerle anlatılan dönüştürme kalitesi ve hızı, işlemcide veya ekran kartında (NVIDIA, Intel, AMD, Apple).
- Biçimler gerçekte ne iseler öyle işaretlenir: yapay zekâyla çözünürlüğü artırılmış, bit hızı artırılmış, bozuk veya filigranlı. Uygun başka bir biçim varken yapay zekâyla çözünürlüğü artırılmış olanlar atlanır.
- Oturum açmak daha iyi bir kalite veya orijinal dosyayı sağlayacaksa bunu belirten bir uyarı.

</details>

<details>
<summary><strong><a id="g-sound"></a>🔊 Ses</strong></summary>

- MP3, M4A, Opus, FLAC veya WAV olarak ya da sitenin sunduğu biçimde **Yalnızca ses**; kalite için “En iyi”, “En küçük dosya” veya “Kayıpsız”.
- Videoda varsa Dolby ve surround ses parçaları.

  <p>
  <img src="tr/sound-dark.webp" alt="Hangi sesin indirileceğini soran bir indirme: yedi dilde ses (orijinali İngilizce), her parçanın bit hızı ve boyutu, ayrıca on iki dilde insanların yazdığı altyazılar">
  </p>

  <p>
  <img src="tr/dolby-dark.webp" alt="Hangi sesin indirileceğini soran bir konser: Opus, AAC, Dolby Digital Plus ve Dolby Digital parçaları">
  </p>

- **Tek dosyada birden çok ses dili**, her biri ayrı bir parça olarak; varsayılan olarak sizin diliniz, yoksa orijinali. Yapay zekâ dublajı ve sesli betimleme parçaları, siz istemedikçe atlanır.
- **Sabit ses seviyesi** (sitenin dengelenmiş sürümü) ve **Eşit ses yüksekliği**.
- Müzik ve podcast'ler için kare kapaklar.
- **Oynatıcınıza uygun etiketlenmiş şarkılar**: albümler bir arada kalır, site belirtiyorsa tarih şarkının çıktığı gündür, sanatçının kendi kanalındaki bir müzik videosu da yalnızca şarkının adıyla görünebilir.

</details>

<details>
<summary><strong><a id="g-extras"></a>📝 Altyazılar ve ekstralar</strong></summary>

- SRT, WebVTT, ASS veya LRC olarak altyazılar: insanların yazdığı veya otomatik, videoda bulunan her dilde ya da tam olarak işaretlediğiniz parçalar.
- **Altyazılar nereye kaydedilsin**: videonun içine, ayrı dosyalara (videonun yanına veya bir altyazı klasörüne) ya da her ikisine; **Yalnızca Transkriptler ekranına** seçildiğinde Arroxy yalnızca altyazı metnini saklar. Metni **Transkript** sekmesinde okuyabilir, **Transkriptler** ekranında arayabilirsiniz. **Yalnızca altyazı** ise sadece altyazıları indirir.
- Zaten sizde olan videolar için **Altyazıları al**: dilleri seçin; Arroxy, videoyu yeniden indirmeden altyazı dosyalarını videonun yanına koyar, videonun içine ekler veya okumanız için metinlerini saklar.
- **Altyazılar açık olarak oynat**: çoğu oynatıcı böylece videonun içindeki ilk dili kendiliğinden gösterir.
- **SponsorBlock**: sponsorlu kısımları, girişleri ve diğer parçaları olduğu gibi bırakın, bölüm olarak işaretleyin veya kesip çıkarın.
- Videonun bir parçası: zaman çizelgesinde bölümleri seçin veya zamanları yazın; en yakın anahtar kareden veya tam yerinden kesin.

  <p>
  <img src="tr/part-dark.webp" alt="Hangi parçanın indirileceğini soran bir çizim kursu: zaman çizelgesinde ve listede bölümleri, ayrıca başlangıç ve bitiş zamanı alanları">
  </p>

- Etiketler, bölümler ve kapak dosyanın içine yazılır; isterseniz küçük resim ve açıklama ayrı dosya olarak kaydedilir.
- **Şarkı sözleri**: açarsanız şarkılara eklenir. Şarkının kendi sitesinde varsa oradan alınır, yoksa [lrclib.net](https://lrclib.net)'te aranır; şarkının etiketlerine yazılır ve yanına `.lrc` dosyası olarak kaydedilir. Zaten sizde olan bir şarkıya sözlerini **Şarkı sözlerini lrclib.net'ten al** ile ekleyebilirsiniz.
- Bir listenin indirmelerinin yanında oynatma listesi dosyası (`.m3u`).
- **Bir videoda söylenenleri okuyun**: tamamlanan video ve ses indirmelerinde bir **Transkript** sekmesi vardır. **Transkripti al** düğmesine basın; Arroxy, sitedeki altyazıların metnini zaman kodlarıyla birlikte, videoyu yeniden indirmeden saklar. Metinde sözcük arayabilir, metni kopyalayabilir, metin veya altyazı olarak kaydedebilirsiniz; yapay zekâ ajanınız da okuyabilir.
- **Transkriptler**, kendi başına bir ekrandır: indirmelerinizde ve kendi klasörlerinizdeki altyazılarda söylenen her şeyde, ayrıca adlarda ve açıklamalarda arama yapar. Bir videoyu orada açıp metnini yanında okuyun: bir satıra basarak videoyu oradan oynatın, satırı kopyalayın veya notlarınıza kaydedin. **Dışa aktar** metnin tamamını kopyalar veya kaydeder.
- **İndirmeyi bölümlere ayırın**: her bölüm ayrı, numaralı bir dosya olur; isterseniz dosyanın tamamı da saklanır.

</details>

<details open>
<summary><strong><a id="g-lists"></a>📋 Oynatma listeleri, kanallar ve listeler</strong></summary>

- Oynatma listeleri, kanallar (Videolar, Shorts, Geçmiş canlı yayınlar, Podcast'ler, Oynatma listeleri), albümler, Mix'ler, beğenilen videolar, Daha sonra izle, arama sonuçları, programlar, akışlar, galeriler ve gönderiler.
- Bir podcast'in YouTube Music'teki sayfasından veya bir kanalın “Podcast'ler” sekmesinden her program kendi klasörüne indirilir.
- Bir kanalın oynatma listeleri veya bir sanatçının albümleri gibi liste içindeki listeler de taranır.
- **Bir listedeki video** için Arroxy, yalnızca o videoyu mu yoksa listenin tamamını mı istediğinizi sorar.
- Kaç tane, hangilerini ve hangi sırayla indireceğinizi seçin ya da kendiniz işaretleyin ve bazılarına farklı bir profil verin.

  <p>
  <img src="tr/list-dark.webp" alt="Hangi videoların indirileceğini soran bir oynatma listesi: işaretlenmiş beş ders, tümü için tek profil ve “5 videoyu indir” düğmesi">
  </p>

  <p>
  <img src="tr/perItem-dark.webp" alt="Aynı oynatma listesi, bazı videolar için farklı profille: ilk ders “4K video”, iki ders “Yalnızca ses”, kalanlar “1080p video”">
  </p>

- **Liste filtreleri**: yalnızca belirli bir tarih aralığına, süreye veya dile uyanları alın, canlı yayınları dışarıda bırakın ya da yalnızca onları alın; isterseniz sadece henüz sizde olmayan ilk öğeleri indirin.

  <p>
  <img src="tr/filters-dark.webp" alt="Bir oynatma listesi için sorulan soru, liste seçenekleri açık: süre, tarih, görüntülenme, kanal sekmeleri ve saklanacak parçalar">
  </p>
- **İndir** düğmesinin yanındaki satır, her videonun hangi kalite ve biçimde ineceğini gösterir: örneğin “en fazla 1080p, MP4”.
- **YouTube başlıkları sizin dilinizde**: bir oynatma listesinden, kanaldan veya aramadan seçim yaparken, yükleyenlerin Arroxy'yi kullandığınız dilde ya da Ayarlar'da seçtiğiniz başka bir dilde yazdığı başlıkları görürsünüz. Dosyalar özgün başlığı korur.
- Zaten sizde olanlar yeniden indirilmez. Kitaplığa eklediğiniz klasörlerdeki dosyalar da, etiketlerinde videonun bağlantısı varsa, buna dahildir.
- Uzun listeler parça parça gelir; **Daha fazla listele** ve **Tümünü listele** ile devamını getirirsiniz. Çok sayıda indirme başlatmadan önce Arroxy size sorar.

</details>

<details>
<summary><strong><a id="g-explore"></a>🧭 Keşfet</strong></summary>

- YouTube'da veya herhangi bir sitede Arroxy'nin içinde gezinin; açık olan videoyu, listeyi veya kanalı profilinizle indirin. **İndir** düğmesinin yanındaki okla başka bir profil seçebilirsiniz.

  <p>
  <img src="tr/explore-dark.webp" alt="Bir kanalın videolar sayfasında Keşfet, adresin yanında “İndir” düğmesi, sayfanın yanındaki panelde “İndirmeler”">
  </p>

- İndirmek için sayfadaki bir bağlantıya sağ tıklayın.
- İndirmeleriniz sayfanın yanındaki bir panelde, sağda veya solda ya da sayfanın üzerinde görünür.
- Adres çubuğu web adreslerini açar veya seçtiğiniz arama motoruyla arama yapar.
- Sayfayı doğrudan araç çubuğundan %25 ile %500 arasında yakınlaştırıp uzaklaştırın.
- Keşfet'in çerezlerini siteye göre görün ve kaldırın.
- **Reklamları engelle** ile gezdiğiniz sayfalardaki reklamları tek tıkla engelleyin (başlangıçta kapalıdır).
- Sayfaların kendi indirmeleri de Arroxy üzerinden klasörlerinize gelir; Keşfet, Arroxy'nin bağlantı ayarını kullanır.
- En çok indirme yaptığınız siteleri gösteren bir başlangıç sayfası.

</details>

<details open>
<summary><strong>🌐 Siteler</strong></summary>

- [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) ve [gallery-dl](https://github.com/mikf/gallery-dl/blob/master/docs/supportedsites.md) listelerindeki binlerce site; YouTube, Bandcamp, Bluesky, DeviantArt, Facebook, Imgur, Instagram, Pixiv, Reddit, SoundCloud, TikTok, Tumblr, Vimeo ve X için ayrıca özel destek.
- **Yalnızca video ve ses değil, görseller ve gönderiler de**: yt-dlp'ye gallery-dl eklendi; artık görsel sitelerinden, galerilerden ve sosyal medya gönderilerinden de indirebilirsiniz. Bir indirici bağlantıyı okuyamazsa sıra diğerine geçer.
- **Siteye göre oturum seçimi**: her sitenin oturumunun nereden alınacağını (tarayıcı profili, çerez dosyası veya Keşfet) ve ne zaman kullanılacağını belirleyin: yalnızca gerektiğinde, daha iyi bir dosya için de veya her indirme için.

  <p>
  <img src="tr/sites-dark.webp" alt="Siteler ekranı ve orada ayarlanmış üç site: oturumu Keşfet'ten alınan ve daha iyi bir dosya için de kullanılan YouTube, “Görseller” profili verilen Instagram ve “Paylaşım için” profili verilen TikTok">
  </p>
- **Bir Facebook gönderisinin resimleri**: hepsi ya da bağlantısıyla tek bir fotoğraf. Albümlerin ve profillerin tamamını indirme henüz çalışmıyor.
- Web sayfasına gömülü video: sayfanın adresini yapıştırın, videoyu alın.
- Bağlantılardaki izleme parçaları temizlenir.
- Bir site izin vermediğinde Arroxy nedenini sade sözcüklerle söyler: ülke engeli, kopya koruması, yaş doğrulaması, yalnızca üyelere açık olması, kaldırılmış olması.

</details>

<details>
<summary><strong><a id="g-profiles"></a>🎛 Profiller</strong></summary>

- Yerleşik profiller: video için (en iyi kalite, 4K'dan 480p'ye, daha küçük dosyalar için AV1), TV'ler için, paylaşım için, “Yalnızca ses”, “Yalnızca altyazı”, “Transkript”, “Görseller”, “Belgeler” ve “Her şey”.

  <p>
  <img src="tr/profiles-dark.webp" alt="Bağlantı eklerken açılan profil seçici: video için, TV'ler için ve yalnızca ses, altyazı veya görseller için olan profiller sütunlar halinde">
  </p>

- **Her bağlantı için doğru profil**: müzik ve podcast'ler ses olarak, resimler görsel olarak indirilir; bir site ona verdiğiniz profili, diğer tüm bağlantılar ise her zamanki profilinizi alır. **Ayarlar › Bağlantılar için profiller** bölümünde hangi bağlantının hangi profili aldığını görür ve değiştirebilirsiniz; Arroxy'yi 1.3 sürümünden önce kullandıysanız bunu oradan açın.
- Kendi profillerinizi oluşturun, gruplayın, simge verin; yerleşik profilleri çoğaltın, gizleyin veya sıfırlayın.

  <p>
  <img src="tr/editor-dark.webp" alt="Profiller ekranında “1080p video” profili: ne indirileceği, en yüksek kalite, altyazılar ve klasör üste sabitlenmiş, diğer tüm seçenekler alttaki bölümlerde">
  </p>

- Profilin altındaki **Bu seferlik** düğmesiyle bir ayarı yalnızca o anda eklediğiniz indirmeler için değiştirebilirsiniz. Profilin ayarları aynı kalır.
- **Varsayılanlarınız**, profilin boş bıraktığı seçenekleri doldurur; her seçenek **Her seferinde sor** olarak ayarlanabilir.
- Sık değiştirdiğiniz birkaç seçenek en başta yer alır; istediğiniz seçenekleri siz de oraya sabitleyebilirsiniz. Gerisini arama bulur, yazım hatası yapsanız bile.
- Her seçeneğin nereden geldiği görünür: otomatik, varsayılanlarınız, profil veya bu indirme.
- Bir indirmenin seçeneklerini değiştirin, ardından profilini güncelleyin veya yeni bir profil olarak kaydedin.
- Bir profili düzenlediğinizde kuyruktaki indirmeler eklendikleri andaki seçenekleri korur.

</details>

<details open>
<summary><strong><a id="g-files"></a>📁 Dosyaların konumu</strong></summary>

- **Medya sunucunuza göre düzenlenmiş dosyalar**: bir kitaplık türü seçin (Müzik, Podcastler, Diziler ve programlar, Filmler, Kurslar, Kanallar ve diğerleri); her indirme, `Artist/Album/03 Title` örneğindeki gibi uygun adlarla kendi klasörüne yerleşir. İsterseniz `.nfo` bilgi dosyaları ve kapaklar da eklenir. Kitaplık türü yalnızca dosyaların diskte nereye kaydedileceğini belirler; **Kitaplık** ekranı, türü ne olursa olsun tüm dosyalarınızı gösterir.

  <p>
  <img src="tr/library-dark.webp" alt="Kitaplık türü “Müzik” olduğunda “Yalnızca ses” profilinin dosyalarının konumu: sanatçı klasörünün altında albümün adını taşıyan bir klasör ve parça numarasıyla başlığı içeren dosya adı. Örnek dosya yolu An artist/An album/03 A track">
  </p>
- Her indirme türünün kendi klasörü olur ya da hepsi tek klasöre gider.
- Dosya adları istediğiniz gibi: başlık, yükleyen, tarih, çözünürlük, liste başlığı, listedeki sıra, program, sezon ve bölüm gibi alanlar; ayrıca kanal, albüm veya programa göre klasörler; isterseniz tek bir dosyanın adını **Önce seç** ekranında kendiniz koyun.
- Ad zaten kullanılıyorsa dosyaya yeni bir ad verilir; uzun adlar sığacak şekilde kısaltılır.
- Klasörün bulunduğu sürücü bağlı değilse veya doluysa indirmeler başarısız olmaz, bekler.

</details>

<details>
<summary><strong>⏯ İndirmeler ve kontrol</strong></summary>

- Duraklatın, devam ettirin, şimdi başlatın, sıraya geri alın, yeniden deneyin, iptal edin ya da tüm indirmeleri bir kerede duraklatın.
- **Aynı anda binlerce bağlantı veya indirme**: hızla yapıştırın, işaretleyin, duraklatın, devam ettirin ve kaldırın; geri kalanlar yüklenirken pencere ilk indirmelerinizi gösterir.
- **Her şey tek listede.** **İndirmeler** ekranında devam edenleri, sizi bekleyenleri ve tamamlananları görürsünüz. Tamamlanan indirmeler bitiş gününe göre gruplanır.
- İndirmelerinizde arama yapın; tümünü ya da yalnızca sizi bekleyenleri, devam edenleri, tamamlananları veya iptal edilenleri gösterin; siteye, türe veya bitiş tarihine göre filtreleyin.
- Kartlar veya geniş bir pencerede tablo: sütunları seçin, taşıyın, genişliklerini değiştirin; indirmeleri ada, duruma, ilerlemeye, boyuta, kaliteye, kanala, siteye, klasöre veya tarihe göre sıralayın.
- **Sırada**, üçüncü görünüm: her sitede sıradaki indirmeyi ve neden beklediğini gösterir. Bir site Arroxy'yi geri çevirdiğinde tek bir indirme, hepsi adına siteyi yeniden dener.
- Birkaç indirmeyi seçip birlikte yönetin; örneğin henüz başlamamış olanların klasörünü değiştirin.
- Menüsünü açmak için bir indirmeye sağ tıklayın; seçili birkaç indirmeye sağ tıkladığınızda ise hepsine birlikte uygulayabileceğiniz işlemleri görürsünüz.
- Başlatmadan ekleyin.
- İndirmeleri seçtiğiniz saatte (örneğin gece) başlatın ve tamamlandıklarında bilgisayarın uyku moduna geçmesini sağlayın.
- **Tüm indirmeler için tek bir ortak hız sınırı**: bir indirme tek başına sınırın tamamını kullanabilir, yeni bir sınır da süren indirmelere, onları yeniden başlatmadan saniyeler içinde yansır. Bazı yayınlar ile kendi yt-dlp veya gallery-dl aracınız bu sınıra uymayabilir.
- Tek bir indirme veya oynatma listesinin tamamı için ayrı bir hız sınırı belirleyin.
- Her indirmenin ayrıntıları: dosyaları, seçenekleri (beklerken değiştirebilirsiniz) ve adımları.
- Site bildiriyorsa, daha indirme başlamadan tam boyutu tabloda görürsünüz.
- Ne kadar süre kaldığını hem her indirme için ayrı ayrı hem de tümü için görürsünüz.
- Her beklemenin nedeni görünür: aynı anda indirme sınırı, bağlantı, dolu veya bağlı olmayan bir sürücü, yavaşlama isteyen bir site, oturum açma.
- **Bekleyen ve kendiliğinden devam eden indirmeler**: bağlantı geri geldiğinde veya henüz çıkmamış bir video yayınlandığında.
- **Bir siteye ulaşamıyor musunuz?** Site yanıt vermediğinde bilgisayarınızda bir proxy uygulaması çalışıyorsa Arroxy bu proxy'yi indirmede önerir. Tek tıklamayla site bu proxy üzerinden denenir; Arroxy yalnızca site yanıt verirse proxy'ye geçer.
- Kendiliğinden yeniden dener, her seferinde biraz daha uzun bekler; bir indirme bir gün boyunca aynı şekilde başarısız olursa denemeyi bırakır; sitenin diğer indirmeleri başarılı oluyorsa daha erken bırakır. Ne kadar süre deneyeceğini siz seçersiniz.
- Aynı nedenle takılan indirmeler tek satırda toplanır ve hepsi için tek düğme vardır; başarısız olanları tek tıklamayla yeniden deneyin.
- Başarısız bir indirmedeki **Sorunu bildir** düğmesi, o indirmenin zaten belirtildiği geri bildirim formunu açar; hesap gerekmez.
- **Aynı anda indirme sayısı**, **Aynı anda sorgulanan bağlantı sayısı** ve **Aynı anda dönüştürme sayısı**; **Site sınırları** bölümünde ise her site için aynı anda kaç indirme yapılacağı, bağlantılar arasındaki bekleme ve saatte kaç bağlantı sorgulanacağı.

</details>

<details>
<summary><strong><a id="g-finished"></a>✅ Tamamlanan indirmeler</strong></summary>

- **İndirmeler** ekranında, tamamlandıkları günün altında kalırlar; dosyaları da [Kitaplıkta](#g-library) görünür.
- Bugünün, son 7 günün veya son 30 günün indirmelerini görün; önce en yeni, en eski veya en büyük olanlar gelecek şekilde ya da ada göre sıralayın.
- Klasörde gösterin, açın, yolunu veya bağlantısını kopyalayın, sitede açın, yeniden indirin ya da dosyalarını Geri Dönüşüm Kutusu'na veya Çöp Sepeti'ne taşıyın.
- **İndirdiğiniz dosyaları sonradan değiştirin.** **İndirmeler** veya **Kitaplık** ekranındaki tamamlanmış bir videonun veya şarkının **…** menüsünde **Kırp**, **Sesi ayıkla** ve **Dönüştür** (videoyu H.264, H.265 veya AV1'e) bulunur; bunlar dosyanın yanında bir kopya oluşturur. **İndirmeler** ekranında aynı menüden ses yüksekliğini eşitleyebilir, dosya türünü değiştirebilir (örneğin MKV'den MP4'e) veya bir YouTube videosundaki sponsorlu kısımları kesip çıkarabilirsiniz. Bu işlemler dosyanın kendisini değiştirir, eskisi de Geri Dönüşüm Kutusu'na veya Çöp Sepeti'ne taşınır.

  Terminalde `arroxy result list` dosyalarınızı listeler; şu komut da bunlardan birinin bir dakikalık kopyasını oluşturur: `arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`

  <p>
  <img src="tr/fileMenu-dark.webp" alt="İndirmesi tamamlanan bir videonun menüsü: “Kırp”, “Sesi ayıkla” ve “Dönüştür”; “Bu dosyayı değiştir” altında “Ses yüksekliği”, “Dosya türünü değiştir”, “Göm” ve “SponsorBlock”">
  </p>

  <p>
  <img src="tr/fileConvert-dark.webp" alt="İndirmesi tamamlanan bir video için “Dönüştür”: video kodeği olarak H.265 seçili ve kopyanın dosyanın yanına kaydedileceğini, dosyanın ise olduğu gibi kalacağını belirten bir not var">
  </p>

- Tamamlanan indirmeler 5 saniye sonra listeden kalkabilir; dosyaları diskte ve Kitaplıkta kalır.

</details>

<details open>
<summary><strong><a id="g-library"></a>📚 Kitaplık</strong></summary>

- **İndirdiğiniz her şey tek bir yerde**, **İndirmeler** ekranından kalktıktan çok sonra bile: her video, şarkı veya belge bir kez; her oynatma listesi, albüm veya kanal ise tek bir öğe olarak, içindekiler ve eksikleriyle birlikte. Geri kalanını tek bir düğmeyle indirirsiniz.
- Küçük resimler veya tablo hâlinde; türe, siteye, zamana, klasörlerinize ve transkripti olup olmamasına göre filtrelerle. Arama; başlığı, sanatçıyı veya dosyayı bulur.
- **Zaten elinizde olan klasörler**: filtrelerdeki **Klasörleriniz** başlığının altında bir video veya müzik klasörü ekleyin; dosyaları indirmelerinizin yanında görünür. Arroxy o klasörde hiçbir şeyi değiştirmez. Oradaki dosyalar değiştiğinde **Senkronize et** düğmesine basın.
- **Her öğenin ayrıntıları**: oynatıcısı, dosyaları, geldiği indirme ve kanal, bulunduğu oynatma listeleri ve ondan oluşturulanlar.
- **Kitaplıktan çıkar**, öğeyi siz geri koyana kadar gizler, dosyalarını ise korur. **Çöp kutusuna taşı** ise önce neyin gideceğini, neyin kalacağını söyler; kendi klasörlerinizdeki dosyalar her zaman kalır.

</details>

<details open>
<summary><strong><a id="g-player"></a>▶ Oynatıcı</strong></summary>

- **Videoları ve müzikleri Arroxy'de oynatın**, kaldığınız yerden. Yarıda bıraktıklarınız Kitaplığın en üstünde sizi bekler. Kendi oynatıcınızı tercih ediyorsanız Ayarlar'da **Kitaplıktakilerin oynatılacağı yer** seçeneğini değiştirin.
- 0,5× ile 4× arasında hızlar ve sessiz kısımları 4× hızda oynatan **Sessizliği atla** seçeneği. Arroxy ikisini de her oynatma listesi veya kurs için ayrı ayrı hatırlar.
- Altyazılar istediğiniz boyutta ve yükseklikte, koyu arka planlı veya arka plansız, daha erken veya daha geç; videoda varsa aynı anda iki dilde.

  <p>
  <img src="tr/player-dark.webp" alt="Arroxy'nin oynatıcısında 1,5× hızda, İngilizce ve İspanyolca altyazılı bir resim dersi; ayarları açık: “Sessizliği atla” ile altyazıların boyutu, yüksekliği, arka planı, zamanlaması ve ikinci dili">
  </p>

- Tam ekran, sayfanın üzerinde küçük bir pencere ya da siz Arroxy'de başka bir şey yaparken altta bir çubukta yalnızca ses.
- Bir oynatma listesinin, albümün veya kursun bir öğesi bitince sıradaki başlar; sıradaki bir videoysa iptal etmek için birkaç saniyeniz olur.
- AVI gibi bazı biçimler Arroxy'de oynatılamaz; tek bir düğme bunları kendi oynatıcınızda açar.

</details>

<details open>
<summary><strong><a id="g-courses"></a>🎓 Kurslar ve notlar</strong></summary>

- **Kurs olarak bir klasör**: Arroxy, eklediğiniz bir klasörün içinde numaralı videolardan oluşan bir klasörü kurs, onun içindeki klasörleri de kursun bölümleri sayar. Yanıldığında herhangi bir klasörü kurs yapabilir veya kurs olmaktan çıkarabilirsiniz.
- **Neleri izlediğinizi görün**, hem ders ders hem de kursun tamamı için; sıradaki derse geçmek için **Devam et** düğmesine basın. Dersleri kendiniz de oynatıldı veya oynatılmadı olarak işaretleyebilirsiniz.
- **Dersin yanındaki dosyalar**, örneğin PDF'ler, belgeler ve arşivler, ait oldukları ders, bölüm veya kursla birlikte görünür. PDF'ler Arroxy'de açılır, yakınlaştırma ve arama da vardır; diğerleri kendi uygulamalarında açılır.
- **Videonun bir anına not**: video oynarken **Not** düğmesine basıp yazın, isterseniz o anın görüntüsüyle birlikte. Notlarınız videonun altında durur; birine bastığınızda video o ana gider.

  <p>
  <img src="tr/note-dark.webp" alt="5:12'de durdurulmuş bir resim dersinin altında yazılmakta olan bir not; o anın görüntüsü işaretli, notun üstünde dersin PDF'i">
  </p>

- **Notlarınız sizindir**: her videonun, seçtiğiniz bir klasörde, örneğin Obsidian kasanızda, tek bir Markdown dosyası olur. Arroxy bu dosyanın yalnızca sonuna ekleme yapar ve orada yaptığınız değişiklikleri gösterir.

</details>

<details>
<summary><strong>⌨ Komut satırı</strong></summary>

- Yalnızca bağlantı eklemek değil, tüm indirmeler, ayarlar, profiller ve oturumlar.
- **Kitaplığınız da**: `arroxy library list` elinizde olanları, `--go-on` ile de devam edebileceklerinizi gösterir; `arroxy folder add ~/Movies` kendi klasörlerinizden birini ekler.
- `arroxy result list --text "<words>"` indirmelerinizde bir şeyin nerede söylendiğini bulur; `arroxy library note <id> --at 1:23 --text "<your note>"` ise o an için not klasörünüze bir not yazar.
- `--from` ile bir dosyadan veya başka bir komutun çıktısından (pipe) alınan bağlantılar; betikler için `--json`.
- Uygulamadaki soruların ve yanıtların aynısı terminalde; yardım, Arroxy çalışmıyorken de açılır ve onu nasıl başlatacağınızı söyler.

</details>

<details open>
<summary><strong><a id="g-settings"></a>⚙ Ayarlar ve güncellemeler</strong></summary>

- Bu bilgisayardaki gibi, doğrudan veya bir proxy (HTTP, HTTPS veya SOCKS5) üzerinden bağlanın.
- **Görünümü siz belirleyin.** Sekiz tema var: gündüz için bir tane, gece için bir tane seçin; vurgu rengini, kontrastı, yazı tipini ve metin boyutunu da kendinize göre ayarlayın. Aurora'da koyu modda kuzey ışıkları, açık modda güneşli bir deniz var. Üstelik her temaya cam efekti verebilirsiniz.
- 16 dil; siz seçmedikçe sisteminizin dili kullanılır. Açık, koyu veya sistemle aynı tema; metin ve denetimler istediğiniz boyutta.

  <p>
  <img src="tr/themes.webp" alt="İndirmeler ekranı yedi temada: Aurora'nın koyu ve açık hâli ile her birinin yarısı koyu, yarısı açık gösterilen altı tema daha">
  </p>

- Ayarlarda arama ve bu cihazda Arroxy'nin kendi ayarlarına dönme olanağı.
- **Arroxy'yi sıfırla** seçeneği işaretlediklerinizi temizler: ayarlarınız, kendi profilleriniz, oturumlarınız veya indirme listesi. İndirilen dosyalar kalır.
- **Günlükler sayfası**: neyin başarısız olduğunu, Arroxy'nin neyi beklediğini ve hangi araçları kurduğunu gösterir; bir satırını olduğu gibi paylaşabilirsiniz. Sitelerin adları yer alır, başlıklar ve bağlantılar yer almaz.
- Arroxy her saat ve Ayarlar'da **Güncellemeler ve araçlar** bölümünü açtığınız anda yeni sürüm olup olmadığını denetler.
- Güncellemeden önce ve sonra, kaçırdığınız sürümler de dahil olmak üzere yenilikler; araçlar yeni bir Arroxy sürümü gerekmeden güncellenir ve Arroxy'nin imzasıyla doğrulanır.
- **Kendi araçlarınız**: Arroxy'nin kurduğu araçlar yerine kendi yt-dlp, gallery-dl veya FFmpeg dosyanızı kullanın.

  <p>
  <img src="tr/tools-dark.webp" alt="“Arroxy'nin kullandığı araçlar”: her birinde “Kendi dosyamı kullan” düğmesi olan yt-dlp, gallery-dl ve FFmpeg, altında kendi Tumblr anahtarınız için bir kutu">
  </p>

</details>

### 💻 Sıradan bir yt-dlp arayüzü değil

İndirme uygulamalarının çoğu, sizin yerinize bir yt-dlp komutu yazan bir pencereden ibarettir. Arroxy öyle değil. Bir yt-dlp komutu bir kez çalışır ve biter. Arroxy ise tüm indirmeleri, kapatıp açsanız da kaybolmayan tek bir kuyrukta tutar; uygulama, `arroxy` komutu ve yapay zekâ ajanınız bu kuyruğu paylaşır. Siteleri yormamak için isteklerinin arasını açar, bir site yavaşlamasını istediğinde de bekleyip kendiliğinden yeniden dener. yt-dlp bir bağlantıyı okuyamazsa Arroxy onu gallery-dl'ye verir ve daha önce ne indirdiğinizi bilir. Bir şey başarısız olduğunda sizi bir metin yığınıyla baş başa bırakmaz, nedenini ve nasıl düzelteceğinizi söyler. Sayfalarca parametre öğrenmeden aynı binlerce siteye ulaşırsınız.

## <a id="install"></a>📥 Yükleme

| Sistem | İndir |
| --- | --- |
| Windows | [![Windows yükleyicisi](https://img.shields.io/badge/Windows-Yükleyici-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Setup.exe) [![Windows, kurulumsuz](https://img.shields.io/badge/Windows-Kurulumsuz-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-win-x64-Portable.exe) |
| macOS | [![macOS, Apple silicon](https://img.shields.io/badge/macOS-Apple%20silicon-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-arm64.dmg) [![macOS, Intel](https://img.shields.io/badge/macOS-Intel-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-mac-x64.dmg) |
| Linux | [![Linux AppImage](https://img.shields.io/badge/Linux-AppImage-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.AppImage) [![Linux Flatpak](https://img.shields.io/badge/Linux-Flatpak-4A90D9?style=for-the-badge&logo=flathub&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.flatpak) [![Linux tar.gz](https://img.shields.io/badge/Linux-tar.gz-6B7280?style=for-the-badge&logo=linux&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/Arroxy-linux-x64.tar.gz) |
| Sağlama toplamları | [![SHA256 sağlama toplamları](https://img.shields.io/badge/SHA256-Sağlama%20toplamları-4B5563?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) |

[**En son sürümün tüm dosyaları →**](https://github.com/Arroxy/arroxy/releases/latest)

Windows ve Linux sürümleri 64 bit Intel ve AMD işlemciler (x64) içindir.

- **Windows:** yükleyici (Setup), Arroxy'yi bilgisayarınıza yükler. Kurulumsuz sürüm (`Arroxy-win-x64-Portable.exe`) yükleme gerektirmeden çalışır, ancak ayarlarınızı, oturumlarınızı ve indirme listenizi kendi dosyasının yanında değil, yüklenen sürümle aynı yerde tutar. İkisi de imzalı olmadığından Windows ilk seferde sizi uyarabilir: bkz. [Windows'ta ilk açılış](#windows-first-launch).
- **macOS:** M serisi Mac'ler için Apple silicon, diğerleri için Intel. Dosyayı açıp Arroxy'yi Uygulamalar klasörüne sürükleyin.
- **Linux:** tek bir komut AppImage'ı menü girdisiyle birlikte yükler ve sürümün sağlama toplamlarıyla doğrular:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh
  ```

  Flatpak'i tercih ederseniz:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/Arroxy/arroxy/main/scripts/install.sh | sh -s -- --flatpak
  ```

  `curl` yok mu? Yerine `wget -qO-` kullanın.

Yükleyiciyle kurulan sürüm, Mac uygulaması ve AppImage kendini günceller. Kurulumsuz sürüm kendini güncellemez. Kurulu sürüme geçebilir veya yeni dosyayı indirebilirsiniz. `tar.gz`, yeni sürümü nereden alacağınızı söyler; Flatpak ise `flatpak update` ile güncellenir.

**Arroxy 0.7'den mi geliyorsunuz?** Arroxy ayarlarınızı, profillerinizi, indirmelerinizi ve Keşfet oturumlarınızı aktarır, nelerin aktarılacağını siz seçersiniz. Tamamlanmamış indirmeler duraklatılmış olarak bekler, bazı sitelerde de yeniden oturum açmanız gerekir. Arroxy eski verileri yalnızca okur, değiştirmez; eski sürüme nasıl döneceğinizi de anlatır.

<details>
<summary><strong><a id="windows-first-launch"></a>🪟 Windows'ta ilk açılış</strong></summary>

Yükleyiciyi veya kurulumsuz sürümü ilk kez açtığınızda Windows **“Windows kişisel bilgisayarınızı korudu”** diyebilir. Arroxy'nin Windows sürümleri imzalı olmadığından SmartScreen bunların yayımcısını tanımaz; bu tek başına dosyalarda bir sorun olduğu anlamına gelmez. Devam etmek için:

<p align="center">
  <img src="win-smartscreen-more-info.png" width="46%" alt="“Windows kişisel bilgisayarınızı korudu” penceresi, “Ek bilgi” bağlantısı işaretli">
  <img src="win-smartscreen-run-anyway.png" width="46%" alt="“Ek bilgi” tıklandıktan sonra aynı pencere, “Yine de çalıştır” düğmesi işaretli">
</p>

1. **Ek bilgi** (More info) bağlantısına tıklayın.
2. **Yine de çalıştır** (Run anyway) düğmesine tıklayın.

**Akıllı Uygulama Denetimi** (Smart App Control) daha sıkı bir korumadır ve Windows 11 yüklü bazı yeni bilgisayarlarda açıktır. Açıkken Windows, Arroxy'yi veya Arroxy'nin ihtiyaç duyduğu bir aracı çalıştırmayı reddedebilir ve **Yine de çalıştır** seçeneğini sunmaz, çünkü bunlar imzalı değildir. Arroxy bu engeli aşamaz.

Microsoft Defender da bazen imzasız uygulamaları işaretler. Dosyayı kaldırırsa **Windows Güvenliği › Virüs ve tehdit koruması › Koruma geçmişi** bölümünden geri yükleyin.

Arroxy'yi yalnızca kendi [sürümler sayfasından](https://github.com/Arroxy/arroxy/releases/latest) indirin. Dosyayı başka bir yerden aldıysanız silin ve bu sayfadan yeniden indirin.

| | Yükleyici (Setup) | Kurulumsuz sürüm |
| --- | :---: | :---: |
| Yükleme yapar | Evet | Hayır: her yerden çalışır |
| Kendini günceller | Evet | Hayır: kurulu sürümü veya yeni dosyayı sunar |
| Başlat menüsünde | Evet | Hayır |
| Kaldırma | Windows ayarlarından | Ayarlar'da **Oturum açtığınızda Arroxy'yi aç** seçeneğini kapatın, ardından dosyayı silin |
| Ayarlar, oturumlar ve indirme listesi | `%LOCALAPPDATA%\Arroxy Core` | `%LOCALAPPDATA%\Arroxy Core` |
| `arroxy` komut satırı | Evet | Hayır |

Hangisini kaldırırsanız kaldırın ayarlarınız, oturumlarınız ve indirme listeniz o klasörde kalır. Onları da kaldırmak için bildirim alanındaki Arroxy menüsünden **Arroxy'den Çık** komutunu seçin, ardından `%LOCALAPPDATA%\Arroxy Core` klasörünü silin.

Başka bir bilgisayara geçmek için bildirim alanındaki menüden **Arroxy'den Çık** komutunu seçin ve bu klasörü yeni bilgisayarda aynı yere kopyalayın. Ayarlarınız ve Arroxy'de açtığınız oturumlar da taşınır. İndirme listesi ve Kitaplık da gelir, ancak Arroxy sürücüleri birbirinden ayırt eder ve yeni bilgisayarın sürücüsünü farklı bir sürücü sayar: eski bilgisayarda yapılan indirmeler, dosyalarını kopyalasanız bile bağlı olmayan bir sürücüde görünür.

</details>

<details>
<summary><strong><a id="linux-first-launch"></a>🐧 Linux'ta ilk açılış</strong></summary>

Yukarıdaki yükleme komutu AppImage'ı sizin için hazırlar. İndirdiğiniz bir AppImage'ı kendiniz çalıştırmak için önce dosyaya çalıştırma izni verin:

```sh
chmod +x Arroxy-linux-x64.AppImage
./Arroxy-linux-x64.AppImage
```

Yine de açılmıyorsa sisteminizde FUSE eksik olabilir (`fuse3`, çoğu masaüstünde bulunur). Bu durumda bağlama (mount) yapmadan çalıştırın:

```sh
./Arroxy-linux-x64.AppImage --appimage-extract-and-run
```

Bir kez başlatıldıktan sonra Arroxy uygulamalar menünüzde de yer alır. Bunu kapatmak için Ayarlar'daki **Arroxy'yi uygulamalar menüsünde göster** seçeneğini kullanın.

`tar.gz`, AppImage paketi olmadan aynı uygulamadır ve FUSE gerektirmez: istediğiniz yere açıp çalıştırın.

```sh
tar xzf Arroxy-linux-x64.tar.gz
./Arroxy-linux-x64/arroxy-app
```

Linux sürümleri yalnızca x64 içindir; Raspberry Pi gibi ARM bilgisayarlarda çalışmaz.

</details>

<details>
<summary><strong><a id="check"></a>🔐 İndirdiğiniz dosyayı doğrulayın (SHA256)</strong></summary>

Her sürümün sağlama toplamları [`SHA256SUMS`](https://github.com/Arroxy/arroxy/releases/latest/download/SHA256SUMS) dosyasında yer alır; böylece bir dosyanın eksiksiz ve değişmeden geldiğini doğrulayabilirsiniz. İndirdiğiniz dosya için sisteminizin komutunu çalıştırın; çıkan toplam, listede o dosyanın satırındakiyle aynı olmalıdır.

- Windows: `certutil -hashfile Arroxy-win-x64-Setup.exe SHA256`
- macOS: `shasum -a 256 Arroxy-mac-arm64.dmg`
- Linux: `sha256sum Arroxy-linux-x64.AppImage`

İkinci bir görüş isterseniz dosyayı [VirusTotal](https://www.virustotal.com)'a yükleyin.

</details>

## <a id="use"></a>🚀 Kullanım

Uygulamada bağlantıyı İndirmeler ekranındaki kutuya yapıştırıp Enter'a basın. Arroxy indirmeyi kuyrukta gösterir, karar vermeniz gereken bir şey varsa sorar ve bittiğinde onu aynı listede, tamamlandığı günün altında tutar. Elinizde olanları bulmak, oynatmak ve düzenlemek için **Kitaplık** ekranını açın.

<p>
<img src="tr/downloads-dark.webp" alt="İndirmeler: bağlantıların yapıştırıldığı kutu, seçiminizi bekleyen bir oynatma listesi, 60 videosundan 14'ü tamamlanmış bir oynatma listesi, süren iki indirme daha, sırada iki indirme ve “Bugün” başlığının altında tamamlananlar">
</p>

<p>
<img src="tr/done-dark.webp" alt="İndirmeler, yalnızca tamamlananlar: bugünkü dört indirme ve birinin açık menüsünde “Klasörde göster”">
</p>

<p>
<img src="tr/table-dark.webp" alt="Aynı indirmeler tablo olarak: her birinin durumu, boyutu, kanalı ve tamamlanma zamanı">
</p>

Aynı işi terminalden de yapabilirsiniz: Windows'ta PowerShell veya Komut İstemi, macOS ve Linux'ta herhangi bir kabuk.

| Komut | Ne yapar? |
| --- | --- |
| `arroxy add "<link>"` | Bağlantıyı indirir ve sonuna kadar takip eder |
| `arroxy plan --look-up "<link>"` | Bağlantıda ne olduğunu gösterir, indirme yapmaz |
| `arroxy task list` | İndirmelerinizi listeler |
| `arroxy library list` | Elinizde olanları listeler: tamamlanan indirmeler ve kendi klasörleriniz |
| `arroxy --help` | Geri kalan her şeyi gösterir |

Tırnakları kaldırmayın: birçok bağlantıda, terminal için ayrı bir anlamı olan `&` karakteri bulunur.

Windows yükleyicisi, Linux yükleme betiği ve Homebrew cask'ı `arroxy` komutunu ekler; Mac uygulaması ve `tar.gz` ise bunu ilk açılışta yapar. Ardından yeni bir terminal açın; Linux'ta komut hâlâ bulunamıyorsa oturumu kapatıp yeniden açın. Kurulumsuz sürümde, Flatpak'ta ve kendiniz indirdiğiniz bir AppImage'da bu komut eklenmez.

## <a id="agent"></a>🤖 Yapay zekâ ajanınızdan isteyin

Ajanınız Arroxy'yi Windows, macOS ve Linux'ta kullanabilir.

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
<kbd>+ MCP destekleyen her uygulama</kbd>
</p>

- **Claude Code**, **Codex** veya başka bir kodlama ajanı: bu satırı ajanınıza yapıştırın. Ajanınız Arroxy'yi kendisi ekler ve onu yeniden başlatmanız gerekip gerekmediğini söyler ya da önce Arroxy'yi yüklemenizi veya güncellemenizi ister.

  ```text
  Arroxy'ye bağlanın: `arroxy agents prompt` komutunu çalıştırın ve yazdırdığı talimatları uygulayın. Komut bulunamazsa `~/.local/bin/arroxy agents prompt` komutunu deneyin. İkisi de çalışmazsa bana Arroxy'yi arroxy.com adresinden yüklememi veya güncellememi, bir kez açmamı ve sizi yeniden başlatmamı söyleyin.
  ```

  `arroxy` komutunu eklemeyen Flatpak'ı veya kendiniz indirdiğiniz bir AppImage'ı kullanıyorsanız bunun yerine Arroxy'deki **Ajanlar** ekranında **İstemi kopyala** düğmesine tıklayıp o istemi yapıştırın.
- **Claude Desktop** (Windows ve macOS), **VS Code**, **VSCodium**, **LM Studio**, **Grok Build** veya **Kiro**: Arroxy'de **Ajanlar** ekranını açıp uygulamanın düğmesine tıklayın. Uygulama açılır ve Arroxy'yi eklemeden önce onayınızı ister.

<p>
<img src="tr/agents-dark.webp" alt="Ajanlar ekranı: Claude Desktop, Grok Build, VS Code, VSCodium, LM Studio ve Kiro için birer düğme, Claude Code ve Codex gibi kodlama ajanları için de “İstemi kopyala” düğmesi">
</p>

Sonra kendi cümlelerinizle isteyin, örneğin:

- “Bu oynatma listesinden yalnızca en yeni 10 öğeyi MP3 olarak indir: `<link>`”
- “Hangi indirmeler başarısız oldu, neden? Şu an indirilebilecek olanları yeniden dene.”
- “Ben söyleyene kadar tüm indirmeleri duraklat.”
- “Filmler klasörümü Kitaplıkta göster, çizim kursumda sırada hangi ders olduğunu da söyle.”
- “Hangi videolarımda perspektiften söz ediliyor, kaçıncı dakikada?”

Arroxy'nin açık olması gerekmez: ajanınızın ilk isteği Arroxy'yi pencere açmadan başlatır (Flatpak'ta önce Arroxy'yi açın). Windows için kurulumsuz sürümü ajana bağlayamazsınız: yükleyiciyi kullanın. Silme ayrı bir adımdır. Böylece ajanınızın uygulaması her seferinde önceden onayınızı isteyebilir. Ajan, örneğin proxy kullanmak için Arroxy'nin bağlantı ayarlarını değiştirmeden önce size sorar. Arroxy'yi bilgisayarınızda bulunan bir yt-dlp, gallery-dl ya da FFmpeg kopyasına geçirmeden önce de onayınızı ister.

**Elle**, MCP destekleyen başka herhangi bir uygulama için: uygulamanın ayarlarındaki MCP sunucularına şunu ekleyin. `you` yazan yere kendi kullanıcı adınızı girin. Kurulumunuz için gereken girdinin tam hâlini **Ajanlar** ekranında bulabilirsiniz.

**VSCodium**'da, Cline veya Roo Code gibi kullandığınız ajan uzantısını bağlayın: her uzantının kendi MCP sunucu listesi vardır. [Claude Code ve Codex için verilen satırı](#agent) uzantıya yapıştırın veya uzantının MCP ayarlarına şunu ekleyin.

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

Kurulumsuz sürüm için girdi yoktur, çünkü bu sürüm her açılışta yeni bir klasöre çıkarılır: yükleyiciyi kullanın.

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

Yükleme betiğiyle (AppImage'ı kendiniz indirdiyseniz aşağıdaki bloktaki son yolun yerine o dosyanın yolunu yazın):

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

Flatpak ile (ajanınız kullanmadan önce Arroxy'yi açın):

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

`tar.gz` ile, ilk açılıştan sonra:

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

<sub>En üstteki görselde yer alan filmler: <a href="https://video.blender.org/videos/watch/1ba07bbb-1456-4293-99a6-833fa450eda0">Singularity © Blender Studio, CC BY-SA</a> · <a href="https://video.blender.org/videos/watch/3d95fb3d-c866-42c8-9db1-fe82f48ccb95">Spring © Blender Foundation, CC BY</a> · <a href="https://video.blender.org/videos/watch/f507dfdc-e73e-45a4-9778-d758cbe1ce96">Cosmos Laundromat © Blender Foundation, CC BY</a></sub>

## <a id="privacy"></a>🔒 Gizlilik

Arroxy hesap gerektirmez; indirmelerinizi, oynattıklarınızla birlikte Kitaplığınızı, profillerinizi ve oturumlarınızı bilgisayarınızda tutar. Anonim kullanım raporları gönderir: yasaların gerektirdiği yerlerde önce sorar, diğer yerlerde raporlar açıktır. Raporları istediğiniz zaman kapatabilirsiniz. Bu raporlar Arroxy'nin sürümünü, nasıl ve ne zaman yüklendiğini, sisteminizi, dilinizi, indirmelerin her sitede ne sıklıkta başarılı olduğunu, bazılarının neden başarısız olduğunu, o sitede oturumunuzun açık olup olmadığını, sitenin nasıl yanıt verdiğini, sitenin istediği şeyin Arroxy'de olup olmadığını ve Arroxy'nin araçlarının hazırlanmasının nasıl sonuçlandığını içerir. Arroxy'yi nasıl kullandığınızı da bildirir ve bunun için yalnızca adları kullanır: kullandığınız özellikler ve düğmeler (komut satırı ve yapay zekâ ajanı uygulamaları dahil), video, ses, resim veya başka dosyalar indirip indirmediğiniz (diğer dosyalar için ZIP veya PDF gibi dosya türleri de bildirilir, dosya adları ise hiçbir zaman bildirilmez), değiştirdiğiniz ayarlar ve Arroxy'nin isteklerinin (örneğin GitHub'da yıldız verme veya geri bildirim gönderme isteğinin) gösterilip gösterilmediği ile bu isteklere evet deyip demediğiniz. Bu raporlar bağlantılarınızı, dosyalarınızı, oturum açma bilgilerinizi veya bir ayarın değerini asla içermez. Sunucumuz ülkenizi de sayıma katar. Geri bildirim yalnızca “Gönder” düğmesine bastığınızda gönderilir ve form, tam olarak ne gönderildiğini gösterir; tanılama bilgilerini kapatmadığınız sürece Arroxy günlüğünün son satırları da bunların arasındadır. Herhangi bir bağlantı eklemeden önce size sorar. SponsorBlock'u açarsanız veya zaten sizde olan bir videoda kullanırsanız Arroxy, SponsorBlock'un sunucusundan küçük bir grup YouTube videosu için bilgi ister ve sizinkini aralarından kendisi seçer. Böylece sunucuya bunun hangi video olduğu söylenmez; ancak sunucu IP adresinizi alır. “Şarkı sözleri” seçeneğini açarsanız veya bir şarkının sözlerini alırsanız lrclib.net'e ilgili şarkının adı, sanatçısı ve süresi ile IP adresiniz iletilir.

## <a id="help"></a>💬 Yardım ve geri bildirim

Bir sorun veya eksik mi var? Uygulamanın kenar çubuğundaki **Geri bildirim** bölümünü kullanın, [bir sorun kaydı açın](https://github.com/Arroxy/arroxy/issues) veya [Discord](https://discord.gg/ueGvXwQH8y)'da sorun. Lütfen hangi sistemi kullandığınızı ve ne yaptığınızı yazın.

Bağış isteğe bağlıdır; bkz. [DONATE.md](../../DONATE.md).

## <a id="contributing"></a>🤝 Katkıda bulunma

[CONTRIBUTING.md](../../CONTRIBUTING.md), Arroxy'nin nasıl geliştirildiğini ve her değişikliğin uyduğu kuralları anlatır. [GLOSSARY.md](../../GLOSSARY.md) Arroxy'de kullanılan terimleri açıklar, [DESIGN.md](../../DESIGN.md) ise ekranlarının nasıl göründüğünü anlatır.

## <a id="terms"></a>📜 Koşullar

Arroxy, ona gösterdiğiniz şeyi indirir. İndirme hakkınız olan içerikler için yapılmıştır: kendi içerikleriniz, herkesin kopyalayabileceği içerikler ve sahibinin, sitenin veya yasaların indirmenize izin verdiği içerikler. Lütfen Arroxy'yi başka bir şey için kullanmayın; hakkınız olmayan şeyleri paylaşmayın ve satmayın.

İndirdiklerinizden ve onlarla ne yaptığınızdan, ayrıca her sitenin kullanım koşullarına ve yaşadığınız yerin yasalarına uymaktan siz sorumlusunuz. Bu, betiklerinizin ve yapay zekâ ajanlarınızın sizin adınıza eklediği indirmeler için de geçerlidir. Arroxy neye hakkınız olduğunu bilemez.

Arroxy özgür bir yazılımdır ve garanti verilmeden sunulur. Yasaların izin verdiği ölçüde, geliştiricileri onu nasıl kullandığınızdan sorumlu değildir. Bunların tamamı [lisansta](../../LICENSE) yazar (AGPL, 15-17. maddeler).

Penceredeki ilk indirmeden önce Arroxy bunu size kısaca gösterir ve **Anladım** düğmesine basmanızı ister; siz basana kadar pencerede eklediğiniz indirmeler bekler. Terminalde, bir betikle, sunucuda veya bir yapay zekâ ajanıyla eklenen indirmeler 1.4.1 sürümünden itibaren hemen başlar ve kısa bir not size bu koşulları bir kez hatırlatır; 1.4.0 sürümünde önce Arroxy'nin çalıştığı yerde `ARROXY_TERMS=understood` değişkenini ayarlayın. `arroxy terms` komutu metni terminalde gösterir.

Arroxy; [yt-dlp](https://github.com/yt-dlp/yt-dlp), [gallery-dl](https://github.com/mikf/gallery-dl) ve [FFmpeg](https://ffmpeg.org) üzerine kuruludur. Bir listedeki adları videolarla eşleştirme yöntemi [spotDL](https://github.com/spotDL/spotify-downloader) projesindeki fikirlerden yararlanır, ancak projenin kodunu kullanmaz.

## <a id="licence"></a>⚖ Lisans

[GNU AGPL v3 veya üstü](../../LICENSE).

## <a id="star-history"></a>⭐ Yıldız geçmişi

<a href="https://www.star-history.com/?repos=Arroxy%2FArroxy&type=timeline&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&legend=top-left">
    <img src="https://api.star-history.com/chart?repos=Arroxy/Arroxy&type=timeline&theme=dark&legend=top-left" alt="Arroxy'nin GitHub'daki yıldız sayısını ilk günden bugüne gösteren çizgi grafik">
  </picture>
</a>
