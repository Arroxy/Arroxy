import { plain } from "./counts.ts";

// How a language says how long ago, as YouTube does on a row ("1 день тому", "vor 2
// Wochen"): how its words for a second, a minute, an hour, a day, a week, a month and
// a year begin where they stand by the number, `;` between the units.  They are
// Unicode's (CLDR 48), listed for the reason the words of counts are.
const words: { readonly [language: string]: string } = {
  af: "sekonde;minuut|minute;uur;dae|dag;weke|week;maand;jaar",
  sq: "sekondë|sekonda;minuta|minutë;orë;ditë;javë;muaj;vit|vjet",
  am: "ሰከንድ|ሰከንዶች;ደቂቃ;ሰዓት|ሰዓቶች;ቀን|ቀናት;ሳምንት|ሳምንታት;ወር|ወራት;ዓመት|ዓመታት",
  ar: "ثاني|ثوان;دقيق|دقائق;ساع;يوم|أيام;أسبوع|أسابيع;شهر|أشهر;سنة|سنت|سنوات",
  hy: "վայրկյան;րոպե;ժամ;օր;շաբաթ;ամիս;տարի",
  as: "ছেকেণ্ড;মিনিট;ঘণ্টা;দিন;সপ্তাহ;মাহ;বছৰৰ|বছৰ",
  az: "saniyə;dəqiqə;saat;gün;həftə;ay;il",
  eu: "segundo;minutu;ordu;egun;aste;hilabete;urte",
  be: "секунд;хвілін;гадзін;дні|дзён|дзень;тыдні|тыдняў|тыдзень;месяц;год|гады|гадоў",
  bn: "সেকেন্ড;মিনিট;ঘণ্টা;দিন;সপ্তাহ;মাস;বছর",
  bs: "sekundi|sekunde|sekundu;minuta|minutu|minute;sat;dan;sedmica|sedmice|sedmicu;mjesec;godina|godinu|godine",
  bg: "секунда|секунди;минута|минути;час;ден|дни;седмици|седмица;месец;година|години",
  my: "စက္ကန့်;မိနစ်;နာရီ;ရက်;ပတ်;လ;နှစ်",
  ca: "segon;minut;hora|hores;dia|dies;setmana|setmanes;mes;any",
  "zh-CN": "秒钟;分钟;小时;天;周;个月;年",
  "zh-HK": "秒;分鐘;小時;日|天;星期|週;個月;年",
  "zh-TW": "秒;分鐘;小時;天;週;個月;年",
  hr: "sekundi|sekunde|sekundu;minuta|minutu|minute;sat;dan;tjedna|tjedan;mjesec;godina|godinu|godine",
  cs: "sekundou|sekundami;minutou|minutami;hodinou|hodinami;dny|dnem;týdny|týdnem;měsíci|měsícem;lety|rokem",
  da: "sekund;minut;time;dag;uge;måned;år",
  nl: "seconde;minuut|minuten;uur;dag;week|weken;maand;jaar",
  en: "second;minute;hour;day;week;month;year",
  "en-GB": "second;minute;hour;day;week;month;year",
  "en-IN": "second;minute;hour;day;week;month;year",
  et: "sekundi;minuti;tunni;päeva;nädala;kuu;aasta",
  fil: "segundo|na segundo;minuto|na minuto;oras|na oras;araw|na araw;linggo|na linggo;buwan|na buwan;taon|na taon",
  fi: "sekunti;minuutti;tunti;päivä;viikko;kuukausi|kuukautta;vuosi|vuotta",
  fr: "seconde;minute;heure;jour;semaine;mois;an",
  "fr-CA": "seconde;minute;heure;jour;semaine;mois;an",
  gl: "segundo;minuto;hora;día;semana;mes;ano",
  ka: "წამ;წუთ;საათ;დღ;კვირ;თვ;წლ",
  de: "Sekunde;Minute;Stunde;Tag;Woche;Monat;Jahr",
  el: "δευτερόλεπτα|δευτερόλεπτο;λεπτό|λεπτά;ώρα|ώρες;ημέρα|ημέρες|μέρ;εβδομάδα|εβδομάδες;μήνα|μήνες;έτη|έτος|χρόν",
  gu: "સેકંડ;મિનિટ;કલાક;દિવસ;અઠવાડિયા;મહિના;વર્ષ",
  iw: "שני;דקה|דקות;שעה|שעות|שעתיים;יום|ימים|יומיים;שבוע;חודש;שנה|שנים|שנתיים",
  hi: "सेकंड;मिनट;घंट;दिन;हफ़्त|सप्ताह;माह|महीन;साल|वर्ष",
  hu: "másodperc;perc;órá;nap;hét|hete;hónap;év",
  is: "sekúndu;mínútu;klukkustund;degi|dögum;viku;mánuði|mánuðum;ári|árum",
  id: "detik;menit;jam;hari;minggu;bulan;tahun",
  it: "secondo|secondi;minuto|minuti;ore|ora;giorni|giorno;settimane|settimana;mesi|mese;anno|anni",
  ja: "秒;分;時間;日;週間;か月;年",
  kn: "ಸೆಕೆಂಡ್|ಸೆಕೆಂಡುಗಳ;ನಿಮಿಷದ|ನಿಮಿಷಗಳ;ಗಂಟೆ;ದಿನದ|ದಿನಗಳ;ವಾರದ|ವಾರಗಳ;ತಿಂಗಳ;ವರ್ಷದ|ವರ್ಷಗಳ",
  kk: "секунд;минут;сағат;күн;апта;ай;жыл",
  km: "វិនាទី;នាទី;ម៉ោង;ថ្ងៃ;សប្ដាហ៍;ខែ;ឆ្នាំ",
  ko: "초;분;시간;일;주;개월;년",
  ky: "секунд;мүнөт;саат;күн;апта;ай;жыл",
  lo: "ວິນາທີ;ນາທີ;ຊົ່ວໂມງ;ມື້;ອາທິດ;ເດືອນ;ປີ",
  lv: "sekundēm|sekundes;minūtes|minūtēm;stundām|stundas;dienām|dienas;nedēļas|nedēļām;mēneša|mēnešiem;gada|gadiem",
  lt: "sekundę|sekundes|sekundžių;minutę|minučių|minutes;valandą|valandų|valandas;dienų|dieną|dienas;savaitę|savaites|savaičių;mėnesį|mėnesių|mėnesius;metų|metus",
  mk: "секунда|секунди;минута|минути;час;ден;седмици|седмица;месец;година|години",
  ms: "saat;minit;jam;hari;minggu;bulan;tahun",
  ml: "സെക്കൻഡ്;മിനിറ്റ്;മണിക്കൂർ;ദിവസം;ആഴ്ച;മാസം;വർഷം",
  mr: "सेकंद;मिनिट;तास;दिवस;आठवड;महिन;वर्ष",
  mn: "секунд;минут;цаг;өд;долоо хоног;сар;жил",
  ne: "सेकेन्ड;मिनेट;घण्टा;दिन;हप्ता;महिना;वर्ष",
  no: "sekund;minutt;time;døgn|dag;uke;måned;år",
  or: "ସେକେଣ୍ଡ;ମିନିଟ୍;ଘଣ୍ଟା;ଦିନ;ସପ୍ତାହ;ମାସ;ବର୍ଷ",
  fa: "ثانیه;دقیقه;ساعت;روز;هفته;ماه;سال",
  pl: "sekund;minut;godzin;dni|dzień;tygodni|tydzień;miesiąc|miesięcy;rok|lat",
  pt: "segundo;minuto;hora;dia;semana;mês|meses;ano",
  "pt-PT": "segundo;minuto;hora;dia;semana;mês|meses;ano",
  pa: "ਸਕਿੰਟ;ਮਿੰਟ;ਘੰਟਾ|ਘੰਟੇ;ਦਿਨ;ਹਫ਼ਤਾ|ਹਫ਼ਤੇ;ਮਹੀਨਾ|ਮਹੀਨੇ;ਸਾਲ",
  ro: "secunde|secundă|de secunde;minut|de minut;ore|oră|de ore;zi|de zile;săptămân|de săptămân;lun|de luni;an|de ani",
  ru: "секунд;минут;час;дня|дней|день;неделю|недели|недель;месяц;год|лет",
  sr: "секунде|секунди;минута|минут;сати|сата|сат;дана|дан;недеља|недеље|недељ;месеца|месеци|месец;година|године",
  "sr-Latn":
    "sekundi|sekunde;minuta|minut;sati|sata|sat;dana|dan;nedelje|nedelja|nedelj;meseca|meseci|mesec;godina|godine",
  si: "තත්පර;මිනිත්තු;පැය;දින;සති;මාස;වසර",
  sk: "sekundou|sekundami;minútou|minútami;hodinou|hodinami;dňom|dňami;týždňom|týždňami;mesiacmi|mesiacom;rokom|rokmi",
  sl: "sekundo|sekundami|sekundama;minuto|minutami|minutama;uro|urama|urami;dnevi|dnevom;tedni|tednom;meseci|mesecem;leti|letom",
  es: "segundo;minuto;hora;día;semana;mes;año",
  "es-419": "segundo;minuto;hora;día;semana;mes;año",
  "es-US": "segundo;minuto;hora;día;semana;mes;año",
  sw: "Sekunde|sekunde;dakika;saa;siku;wiki;miezi|mwezi;mwaka|miaka",
  sv: "sekund;minut;timme|timmar;dag;vecka|veckor;månad;år",
  ta: "விநாடிக்கு|விநாடிகளுக்கு;நிமிடத்திற்கு|நிமிடங்களுக்கு;மணிநேரம்;நாளுக்கு|நாட்களுக்கு;வாரத்திற்கு|வாரங்களுக்கு;மாதத்துக்கு|மாதங்களுக்கு;ஆண்டிற்கு|ஆண்டுகளுக்கு",
  te: "సెకను|సెకన్ల;నిమిషం|నిమిషాల;గంట;రోజు;వారం|వారాల;నెల;సంవత్సరం|సంవత్సరాల",
  th: "วินาที;นาที;ชั่วโมง;วัน;สัปดาห์;เดือน;ปี",
  tr: "saniye;dakika;saat;gün;hafta;ay;yıl",
  uk: "секунд;хвилин;годин;дні|день;тижні|тиждень;місяці|місяць;рік|роки|років",
  ur: "سیکنڈ;منٹ;گھنٹے|گھنٹہ;دن;ہفتہ|ہفتے;مہینہ|مہینے;سال",
  uz: "soniya;daqiqa;soat;kun;hafta;oy;yil",
  vi: "giây;phút;giờ;ngày;tuần;tháng;năm",
  zu: "isekhondi|amasekhondi;iminithi|amaminithi;ihora|emahoreni;osukwini|ezinsukwini;evikini|amaviki;inyanga|izinyanga;unyaka|iminyaka",
};
const seconds = [1, 60, 3600, 86_400, 7 * 86_400, 30 * 86_400, 365 * 86_400];
// These may say the unit before its number, where all others say it after.
const unitFirst = new Set(["si", "sw", "zu"]);
// These two write one and two of a unit with no digit, and end the word for two so.
const two: { readonly [language: string]: RegExp } = {
  ar: /ين(?: |$)/u,
  iw: /יים(?: |$)|(?:שתי|שני) /u,
};

type Units = ReadonlyArray<readonly [word: string, seconds: number]>; // longest first
const known = new Map<string, Units>();
const unitsIn = (language: string): Units => {
  const have = known.get(language);
  if (have !== undefined) return have;
  const made = (words[language] ?? "")
    .split(";")
    .flatMap((unit, i) => unit.split("|").map((w) => [plain(w), seconds[i]!] as const))
    .filter(([w]) => w !== "")
    .toSorted(([a], [b]) => b.length - a.length);
  known.set(language, made);
  return made;
};

/**
 * How many seconds ago `text`, on a page in `language`, says something was put up, to
 * its unit; undefined where it doesn't say.  Never given a date, whose day or month
 * reads as a unit in some languages.
 */
export const ageIn = (language: string, text: string | undefined): number | undefined => {
  if (text === undefined) return undefined;
  const said = plain(text);
  // Some Hebrew words have their number again in brackets.
  const number = /(?<!\()\d+/.exec(said);
  const beginsIn = (part: string) =>
    unitsIn(language).find(([w]) => ` ${part}`.includes(` ${w}`))?.[1];
  if (number === null) {
    const unit = two[language] === undefined ? undefined : beginsIn(said);
    return unit === undefined ? undefined : unit * (two[language]!.test(said) ? 2 : 1);
  }
  const after = said.slice(number.index + number[0].length).trimStart();
  const unit =
    unitsIn(language).find(([w]) => after.startsWith(w))?.[1] ??
    (unitFirst.has(language) ? beginsIn(said.slice(0, number.index)) : undefined);
  return unit === undefined ? undefined : Number(number[0]) * unit;
};
