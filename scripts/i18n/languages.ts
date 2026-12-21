// The languages Arroxy's first release ships, by BCP 47 tag, with the
// English name a model is told in its prompt (a tag alone, "pt-BR" or
// "zh-Hans", leaves the variant and script to guess) and, where a model's
// default would miss it, how the language's own software speaks: every
// prompt (glossary, translation, read-back) quotes it.

export type Language = { readonly name: string; readonly style?: string };

export const LANGUAGES: Readonly<Record<string, Language>> = {
  es: {
    name: "Spanish",
    style:
      "Neutral Latin American Spanish, as Windows, macOS, Android and Google's apps write it for Latin America: «video», never «vídeo»; «en vivo», never «en directo»; «celular», never «móvil» or «teléfono»; «Configuración», never «Ajustes»; «agregar», never «añadir»; «presionar» a key and «hacer clic» on a button, never «pulsar»; «ingresar», never «introducir»; the key «Enter», never «Intro»; «computadora portátil», never «laptop», «notebook» or «portátil» alone; «archivo», never «fichero»; the preterite for a finished event («No se pudo descargar», «Pegaste»), never the perfect; no vosotros forms and no Spain-only words. Address the person with an informal «tú» only where the English addresses them directly. In a plural's `many` branch (an exact million, two million and so on) a noun right after the count takes «de»: «# de archivos», «# de tareas», never «# archivos»; a count with no noun after it takes none.",
  },
  ru: { name: "Russian" },
  fr: {
    name: "French",
    style:
      "In a plural's `many` branch (an exact million, two million and so on) a noun right after the count takes «de»: «# de tâches», «# d’abonnements», never «# tâches». A count with no noun after it takes none.",
  },
  "pt-BR": {
    name: "Brazilian Portuguese",
    style:
      "In a plural's `many` branch (an exact million, two million and so on) a noun right after the count takes «de»: «# de downloads», «# de tarefas», never «# downloads». A count with no noun after it takes none.",
  },
  "zh-Hans": { name: "Simplified Chinese" },
  de: {
    name: "German",
    style:
      "German as Windows, Firefox and Google's apps write it: address the person as Sie throughout, never du. Buttons and menu items that name an action are infinitives (Speichern, Herunterladen). Use German quotation marks („…“).",
  },
  nl: {
    name: "Dutch",
    style:
      "Dutch as macOS and Google's apps write it: address the person as je and jouw throughout, never u. Buttons and menu items that name an action are infinitives (Opslaan, Downloaden).",
  },
  tr: {
    name: "Turkish",
    style:
      "Turkish as Windows, macOS and Google's apps write it: address the person with the polite plural (siz forms such as -in, -iniz), never sen. Buttons and menu items that name an action are the short imperatives those apps use (Kaydet, İndir, İptal). Attach suffixes to a placeholder with an apostrophe as Turkish writes them after names.",
  },
  ja: {
    name: "Japanese",
    style:
      "Japanese as Windows, macOS and Google's apps write it: sentences in the polite です/ます form, buttons and menu items as short nouns or verb stems (保存, ダウンロード, キャンセル). Full-width punctuation (、。「」（）) in Japanese text; 「」 around a quoted label.",
  },
  ar: {
    name: "Arabic",
    style:
      "Modern Standard Arabic as Arabic Windows, macOS, Android and Google's apps write it: plain and short, no dialect. Buttons and menu items read as those apps' do. Address the person as those apps do, and prefer a noun or a passive form where a gendered verb would otherwise be needed. Use Arabic punctuation (، ؛ ؟). Product, tool and format names stay in Latin letters.",
  },
  it: {
    name: "Italian",
    style:
      "Italian as Windows, macOS and Firefox write it: address the person as tu throughout, never Lei. Buttons and menu items that name an action are the short forms those apps use (Salva, Scarica, Annulla). In a plural's many branch only, which is for exact millions, a noun after the count takes «di» (# di download, # di siti), as «1 milione di download» does; the one and other branches never do.",
  },
  ko: {
    name: "Korean",
    style:
      "Korean as Windows and macOS write it: sentences in the formal polite 합니다/하십시오 style, or the honorific 하세요 for a request, never the plain 해요 style or 반말; buttons and menu items as short nouns (저장, 다운로드, 취소). After a placeholder, rephrase so no particle depends on its last sound; where none avoids it, write both forms as those apps do, such as 을(를).",
  },
  "zh-Hant": {
    name: "Traditional Chinese (Taiwan)",
    style:
      "Traditional Chinese as Taiwan's Windows, macOS, Android, YouTube and Google's apps write it, never Simplified Chinese converted character by character, and never Hong Kong's words where Taiwan's differ: 檔案 for a file (never 文件), 資料夾, 設定 (never 設置), 影片 (never 視頻), 音訊 (never 音頻), 網路 (never 網絡), 預設 (never 默認), 資訊 (never 信息), 使用者 (never 用戶), 品質 (never 質量), 解析度 (never 分辨率), 螢幕 (never 屏幕), 軟體, 程式 (never 程序), 伺服器, 支援, 登入, 播放清單, 剪貼簿, 連結. Address the person as 您 where those apps do. Full-width punctuation (，。、：；？！「」（）) in Chinese text; 「」 around a quoted label.",
  },
  pl: {
    name: "Polish",
    style:
      "Polish as Windows, macOS, Android and Google's apps write it: address the person informally in the second person singular (Twój, możesz) where the English addresses them, otherwise prefer an impersonal form; buttons and menu items that name an action are the short imperatives those apps use (Zapisz, Pobierz, Anuluj, Wstrzymaj, Wznów). Every count agrees with its noun by Polish rules: `one` for 1, `few` for 2–4, 22–24, 32–34 and so on but never 12–14 (# pliki), `many` for 0, 5–21, 25–31 and so on (# plików), `other` for fractions (# pliku). Use Polish quotation marks („…”).",
  },
  uk: {
    name: "Ukrainian",
    style:
      "Ukrainian as Ukrainian Windows, macOS, Android, Firefox and Google's apps write it, never a calque from Russian: Налаштування not Настройки, Скасувати not Відмінити, наступний not слідуючий, протягом not на протязі, залежно від not в залежності від, у разі not у випадку, збігатися not співпадати, є not являється, за замовчуванням or типово not по замовчуванню. Buttons and menu items that name an action are infinitives (Зберегти, Завантажити), and one that only closes or confirms reads as those apps' do (Готово); sentences address the person as ви, lowercase.",
  },
};
