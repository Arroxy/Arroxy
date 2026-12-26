// A count as YouTube writes it in the language its page is in: "72M views",
// "72 млн переглядів", "7200万回視聴", "7.2 करोड़ व्यू".

// Each language's words for a power of ten, by the power, `|` between them: a word
// bends with its number.  They are Unicode's (CLDR 48), which YouTube shortens by, and
// for kn, ml, ta and te YouTube's own lakh and crore, which CLDR lacks there.  They
// are listed here rather than read from `Intl`, whose data Electron trims: it holds
// none for Belarusian or Georgian, and a word nobody knows would make 72 of 72 million.
const words: { readonly [language: string]: { readonly [power: number]: string } } = {
  af: { 3: "k|duisend", 6: "m|miljoen", 9: "mjd|miljard" },
  sq: { 3: "mijë", 6: "mln|milion", 9: "mld|miliard" },
  am: { 3: "ሺ", 6: "ሚ|ሚሊዮን", 9: "ቢ|ቢሊዮን" },
  ar: { 3: "ألف|آلاف", 6: "مليون|ملايين", 9: "مليار" },
  hy: { 3: "հզր|հազար", 6: "մլն|միլիոն", 9: "մլրդ|միլիարդ" },
  as: { 3: "হাজাৰ", 5: "লাখ", 6: "নিযুত", 8: "নিঃ", 9: "শঃ কোঃ|শঃ কঃ|শত কোটি" },
  az: { 3: "min", 6: "mln|milyon", 9: "mlrd|milyard" },
  eu: { 6: "milioi" },
  be: {
    3: "тыс.|тысяча|тысячы|тысяч",
    6: "млн|мільёна|мільён|мільёны|мільёнаў",
    9: "млрд|мільярда|мільярд|мільярды|мільярдаў",
  },
  bn: { 3: "হা|হাজার", 5: "লা|লাখ", 7: "কো|কোটি", 10: "শত কো" },
  bs: {
    3: "hilj.|hiljada|hiljade",
    6: "mil.|milion|miliona",
    9: "mlrd.|milijarda|milijardi|milijarde",
  },
  bg: { 3: "хил.|хиляди", 6: "млн.|милиона|милион", 9: "млрд.|милиарда|милиард" },
  my: { 3: "ထောင်", 4: "သောင်း", 5: "သိန်း", 6: "သန်း", 7: "ကုဋေ|ဋေ" },
  ca: { 3: "k|miler|milers", 6: "milions|milió", 9: "kM|milers de milions|miler de milions" },
  "zh-CN": { 4: "万", 8: "亿" },
  "zh-HK": { 4: "萬", 8: "億" },
  "zh-TW": { 4: "萬", 8: "億" },
  hr: {
    3: "tis.|tisuća|tisuće",
    6: "mil.|milijun|milijuna",
    9: "mlr.|milijarda|milijardi|milijarde",
  },
  cs: {
    3: "tis.|tisíc|tisíce",
    6: "mil.|milionu|milion|miliony|milionů",
    9: "mld.|miliardy|miliarda|miliard",
  },
  da: { 3: "t|tusind", 6: "mio.|million|millioner", 9: "mia.|milliard|milliarder" },
  nl: { 3: "duizend", 6: "mln.|miljoen", 9: "mld.|miljard" },
  en: { 3: "thousand", 6: "million", 9: "billion" },
  "en-GB": { 3: "k|thousand", 6: "m|million", 9: "bn|billion" },
  "en-IN": { 3: "thousand", 5: "L|lakh", 7: "Cr|crore", 10: "KCr" },
  et: { 3: "tuh|tuhat", 6: "mln|miljonit|miljon", 9: "mld|miljardit|miljard" },
  fil: { 3: "libo", 6: "milyon", 9: "bilyon" },
  fi: { 3: "t.|tuhat|tuhatta", 6: "milj.|miljoonaa|miljoona", 9: "mrd.|miljardia|miljardi" },
  fr: { 3: "k|millier|mille", 6: "million|millions", 9: "Md|milliard|milliards" },
  "fr-CA": { 3: "k|mille", 6: "million|millions", 9: "G|milliard|milliards" },
  gl: { 6: "millóns|millón" },
  ka: { 3: "ათ.|ათასი", 6: "მლნ.|მილიონი", 9: "მლრდ.|მლრ.|მილიარდი" },
  de: { 3: "Tsd.|Tausend", 6: "Mio.|Millionen|Million", 9: "Mrd.|Milliarden|Milliarde" },
  el: {
    3: "χιλ.|χιλιάδα|χιλιάδες",
    6: "εκ.|εκατομμύρια|εκατομμύριο",
    9: "δισ.|δισεκατομμύρια|δισεκατομμύριο",
  },
  gu: { 3: "હજાર", 5: "લાખ", 7: "કરોડ", 9: "અબજ", 11: "નિખર્વ" },
  iw: { 3: "אלף", 6: "מיליון", 9: "מיליארד" },
  hi: { 3: "हज़ार", 5: "लाख", 7: "क॰|करोड़", 9: "अ॰|अरब", 11: "ख॰|खरब" },
  hu: { 3: "E|ezer", 6: "millió", 9: "Mrd|milliárd" },
  is: { 3: "þ.|þúsund", 6: "m.|milljón|milljónir", 9: "ma.|milljarður|milljarðar" },
  id: { 3: "rb|ribu", 6: "jt|juta", 9: "M|miliar" },
  it: { 3: "mila", 6: "Mln|milioni|milione", 9: "Mld|miliardi|miliardo" },
  ja: { 4: "万", 8: "億" },
  kn: { 3: "ಸಾ|ಸಾವಿರ", 5: "ಲಕ್ಷ", 6: "ಮಿ|ಮಿಲಿಯನ್", 7: "ಕೋಟಿ", 9: "ಬಿ|ಬಿಲಿಯನ್" },
  kk: { 3: "мың|м.", 6: "млн|миллион", 9: "млрд|миллиард" },
  km: { 3: "ពាន់", 6: "លាន", 9: "ប៊ីលាន" },
  ko: { 3: "천", 4: "만", 8: "억" },
  ky: { 3: "миң", 6: "млн|миллион", 9: "млд|миллиард" },
  lo: { 3: "ພັນ", 5: "ແສນ", 6: "ລ້ານ", 9: "ຕື້" },
  lv: { 3: "tūkst.|tūkstotis|tūkstoši", 6: "milj.|miljons|miljoni", 9: "mljrd.|miljards|miljardi" },
  lt: {
    3: "tūkst.|tūkstantis|tūkstančio|tūkstančiai|tūkstančių",
    6: "mln.|milijono|milijonas|milijonai|milijonų",
    9: "mlrd.|milijardo|milijardas|milijardai|milijardų",
  },
  mk: { 3: "илј.|илјада|илјади", 6: "мил.|М|милион|милиони", 9: "милј.|ми.|милијарда|милијарди" },
  ms: { 3: "ribu", 6: "J|juta", 9: "bilion" },
  ml: { 3: "ആയിരം", 5: "ലക്ഷം", 6: "ദശലക്ഷം", 7: "കോടി", 9: "ബില്യൺ" },
  mr: { 3: "ह|हजार", 5: "लाख", 7: "कोटी", 9: "अब्ज", 11: "खर्व" },
  mn: { 3: "мян.|мян|мянга", 6: "сая", 9: "тэрбум|Т" },
  ne: { 3: "हजार", 5: "लाख", 7: "करोड", 9: "अरब", 11: "खरब" },
  no: { 3: "k|tusen", 6: "mill.|millioner|million", 9: "mrd.|milliarder|milliard" },
  or: { 3: "ହ|ହଜାର", 6: "ନି|ନିୟୁତ", 9: "ବି|ଶହକୋଟି" },
  fa: { 3: "هزار", 6: "میلیون", 9: "میلیارد" },
  pl: {
    3: "tys.|tysiąc|tysiąca|tysiące|tysięcy",
    6: "mln|miliona|milion|miliony|milionów",
    9: "mld|miliarda|miliard|miliardy|miliardów",
  },
  pt: { 3: "mil", 6: "mi|milhão|milhões", 9: "bi|bilhão|bilhões" },
  "pt-PT": { 3: "mil", 6: "milhões|milhão", 9: "mM|mil milhões" },
  pa: { 3: "ਹਜ਼ਾਰ", 5: "ਲੱਖ", 7: "ਕਰੋੜ", 9: "ਅਰਬ", 11: "ਖਰਬ" },
  ro: {
    3: "mie|mii|de mii",
    6: "mil.|milioane|milion|de milioane",
    9: "mld.|miliarde|miliard|de miliarde",
  },
  ru: {
    3: "тыс.|тысяча|тысячи|тысяч",
    6: "млн|миллиона|миллион|миллионов",
    9: "млрд|миллиарда|миллиард|миллиардов",
  },
  sr: {
    3: "хиљ.|хиљада|хиљаде",
    6: "мил.|милион|милиона",
    9: "млрд.|милијарда|милијарди|милијарде",
  },
  "sr-Latn": {
    3: "hilj.|hiljada|hiljade",
    6: "mil.|milion|miliona",
    9: "mlrd.|milijarda|milijardi|milijarde",
  },
  si: { 3: "ද|දහස", 6: "මි|මිලියන", 9: "බි|බිලියන" },
  sk: {
    3: "tis.|tisíc|tisíca|tisíce",
    6: "mil.|milióna|milión|milióny|miliónov",
    9: "mld.|miliardy|miliarda|miliárd",
  },
  sl: {
    3: "tis.|tisoč",
    6: "mio.|milijoni|milijon|milijona|milijonov",
    9: "mrd.|milijarde|milijarda|milijardi|milijard",
  },
  es: { 3: "mil", 6: "millones|millón", 9: "mil M|mil millones" },
  "es-419": { 3: "k|mil", 6: "millones|millón", 9: "mil M|mil millones" },
  "es-US": { 3: "mil", 6: "millones|millón", 9: "mil M|mil millones" },
  sw: { 3: "elfu", 6: "milioni", 9: "bilioni" },
  sv: { 3: "tn|tusen", 6: "mn|miljoner|miljon", 9: "md|miljarder|miljard" },
  ta: { 3: "ஆ|ஆயிரம்", 5: "லட்சம்", 6: "மி|மில்லியன்", 7: "கோடி", 9: "பி|பில்லியன்" },
  te: { 3: "వే|వేయి|వేలు", 5: "లక్ష|లక్షలు", 6: "మి|మిలియన్లు|మిలియన్", 7: "కోటి|కోట్లు", 9: "బి|బిలియన్లు|బిలియన్" },
  th: { 3: "พัน", 4: "หมื่น", 5: "แสน", 6: "ล้าน", 9: "พันล้าน", 10: "หมื่นล้าน", 11: "แสนล้าน" },
  tr: { 3: "B|bin", 6: "Mn|milyon", 9: "Mr|milyar" },
  uk: {
    3: "тис.|тисяча|тисячі|тисяч",
    6: "млн|мільйона|мільйон|мільйони|мільйонів",
    9: "млрд|мільярда|мільярд|мільярди|мільярдів",
  },
  ur: { 3: "ہزار", 5: "لاکھ", 7: "کروڑ", 9: "ارب", 11: "کھرب" },
  uz: { 3: "ming", 6: "mln|million", 9: "mlrd|milliard" },
  vi: { 3: "N|nghìn", 6: "Tr|triệu", 9: "T|tỷ" },
  zu: { 3: "inkulungwane", 6: "isigidi", 9: "isigidi sezigidi" },
};
// The letters it writes in any language that has no word of its own for them.
const letters = { K: 3, M: 6, B: 9 };
type Scales = ReadonlyArray<readonly [word: string, scale: number]>; // longest first

// Any script's digits as 0 to 9: Unicode keeps each script's ten in a row.
const latin = (s: string): string =>
  s.replace(/\p{Nd}/gu, (d) => {
    if (d >= "0" && d <= "9") return d;
    const at = d.codePointAt(0)!;
    let zero = at;
    while (at - zero < 9 && /^\p{Nd}$/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String(at - zero);
  });
/** `s` with its digits as 0 to 9, no mark that shows nothing, and every space as one plain one. */
export const plain = (s: string): string =>
  latin(s.normalize("NFC").replace(/[\p{Cf}]/gu, "")).replace(/\s+/gu, " ");

const known = new Map<string, Scales>();
const scalesIn = (language: string): Scales => {
  const have = known.get(language);
  if (have !== undefined) return have;
  const powers = new Map(Object.entries(letters));
  for (const [power, said] of Object.entries(words[language] ?? {}))
    for (const w of said.split("|")) powers.set(plain(w), Number(power));
  const made = [...powers]
    .map(([w, power]) => [w, 10 ** power] as const)
    .toSorted(([a], [b]) => b.length - a.length);
  known.set(language, made);
  return made;
};
// Scripts that put no space between words, or a counting word at the end of one.
const unspaced =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Bengali}\p{Script=Oriya}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]$/u;

/**
 * The count `text` holds, on a page in `language`; undefined where it holds
 * none, or a part of a word this doesn't know ("7,2 …").
 */
export const countIn = (language: string, text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  const said = plain(text);
  // "No views", as English alone is read: the reader asks some pages in it always.
  if (language.startsWith("en") && /^no\b/i.test(said)) return 0;
  const number = /\d(?:[\d.,'’٫٬ ]*\d)?/u.exec(said)?.[0];
  if (number === undefined) return undefined;
  const from = said.indexOf(number);
  const before = said.slice(0, from).trimEnd();
  const after = said.slice(from + number.length).trimStart();
  const scale = scalesIn(language).find(
    ([w]) =>
      (after.startsWith(w) &&
        (unspaced.test(w) || !/^[\p{L}\p{M}]/u.test(after.slice(w.length)))) ||
      (before.endsWith(w) && !/\p{L}$/u.test(before.slice(0, -w.length))),
  )?.[1];
  const digits = (s: string) => s.replace(/\D/g, "");
  // One or two digits after a mark are a part, which only a shortened count has.
  const [, whole = number, part = ""] = /^(.*\d)[.,٫](\d{1,2})$/u.exec(number) ?? [];
  if (part !== "" && scale === undefined) return undefined;
  return Math.round(Number(`${digits(whole)}.${part || "0"}`) * (scale ?? 1));
};
