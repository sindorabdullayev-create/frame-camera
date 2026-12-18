// Every word on screen, in three languages. Hints are short: people read them while moving.
export const LANGS = { uz: "O‘zbekcha", ru: 'Русский', en: 'English' };
const W = {
  right: ["O‘ngga suring", 'Правее', 'Move right'], left: ['Chapga suring', 'Левее', 'Move left'],
  lower: ['Pastroq qarating', 'Ниже', 'Aim lower'], higher: ['Balandroq qarating', 'Выше', 'Aim higher'],
  straighten: ["Telefonni to‘g‘rilang", 'Выровняйте телефон', 'Straighten up'], hold: ['Shunday ushlang', 'Держите так', 'Hold it there'],
  back: ['Biroz orqaga yuring', 'Отойдите немного', 'Step back a little'], shoot: ['Suratga oling', 'Снимайте', 'Take the shot'],
  still: ['Qimirlamang', 'Не двигайтесь', 'Hold still'], look: ['Kadr qidiryapman', 'Ищу кадр', 'Looking for a shot'],
  wide: ['Keng kadr, qimirlamang', 'Общий план, не двигайтесь', 'Wide shot, hold still'], scanning: ['Skan qilyapman', 'Сканирую', 'Scanning'],
  got: ['Olindi', 'Готово', 'Got it'], lost: ["Kadr yo‘qoldi, qayta chizing", 'Кадр потерян, нарисуйте снова', 'Lost it, draw it again'],
  badShot: ["Surat chiqmadi, yana urining", 'Не получилось, попробуйте ещё', "That didn't work, try again"],
  full: ["Xotira to‘la, rasmlarni saqlang", 'Память заполнена, сохраните фото', 'Storage is full, save your photos'],
  start: ['Kamerani ochish', 'Открыть камеру', 'Open camera'], opening: ['Ochilyapti…', 'Открываю…', 'Opening…'], loading: ['Tayyorlanyapti…', 'Загружаю…', 'Getting ready…'], again: ['Qayta urinish', 'Повторить', 'Try again'],
  intro: ["Nuqtani doiraga olib boring. Hammasi yashil bo‘lganda suratga oling.", 'Наведите точку на круг. Когда всё станет зелёным, снимайте.', 'Bring the dot to the circle. When everything turns green, take the shot.'],
  denied: ["Frame’ga kamera kerak. Manzil yonidagi menyudan sayt sozlamalarini oching va kameraga ruxsat bering.", 'Frame нужна камера. Откройте настройки сайта в меню рядом с адресом и разрешите камеру.', 'Frame needs the camera. Open the website settings from the menu beside the address and allow Camera.'],
  broken: ["Kamera ochilmadi. Kamerani ishlatayotgan boshqa ilovalarni yoping.", 'Камера не открылась. Закройте другие приложения с камерой.', "The camera didn't open. Close other apps that use it."],
  offline: ['Yuklanmadi. Internetni tekshiring.', 'Не загрузилось. Проверьте интернет.', "It didn't load. Check your connection."], stopped: ["Kamera to‘xtadi.", 'Камера остановилась.', 'The camera stopped.'],
  insecure: ['Bu sahifa https bilan boshlanadigan manzilda ochilishi kerak.', 'Страницу нужно открыть по адресу с https.', 'Open this page from an address that starts with https.'],
  scan: ['Skan', 'Скан', 'Scan'], result: ['Shunday chiqadi', 'Так получится', "How it'll look"], settings: ['Sozlamalar', 'Настройки', 'Settings'],
  autoZoom: ["O‘zi yaqinlashtirsin", 'Автоматический зум', 'Zoom by itself'], autoShoot: ["O‘zi suratga olsin", 'Снимать автоматически', 'Shoot by itself'],
  voice: ['Ovoz bilan aytsin', 'Говорить подсказки', 'Say it out loud'], grid: ["To‘r chiziqlari", 'Сетка', 'Grid lines'], language: ['Til', 'Язык', 'Language'],
  tipTap: ['Narsani tanlash uchun ustiga bosing', 'Нажмите на объект, чтобы выбрать его', 'Tap something to choose it'], tipDraw: ["Kadrni o‘zingiz chizish uchun barmog‘ingizni suring", 'Проведите пальцем, чтобы нарисовать свой кадр', 'Drag a finger to draw your own frame'],
  done: ['Yopish', 'Закрыть', 'Done'], save: ['Saqlash', 'Сохранить', 'Save'], saveAll: ['Hammasi', 'Все', 'All'], ready: ['Tayyor, bosing', 'Готово, нажмите', 'Ready, tap'], wait: ['Kuting…', 'Подождите…', 'Wait…'],
  remove: ["O‘chirish", 'Удалить', 'Delete'], sure: ["Rostdan o‘chirilsinmi?", 'Точно удалить?', 'Really delete?'], none: ["Hali rasm yo‘q", 'Пока нет фото', 'No photos yet'],
  saveHelp: ["Chiqqan oynada Save Image’ni tanlang", 'В открывшемся окне выберите «Сохранить изображение»', 'Choose Save Image in the window that opens'],
  looks: ['Rang', 'Цвет', 'Looks'], light: ['Sozlash', 'Правка', 'Adjust'], crop: ['Kesish', 'Кадр', 'Crop'], border: ['Ramka', 'Рамка', 'Border'],
  strength: ['Kuchi', 'Сила', 'Strength'], ev: ["Yorug‘lik", 'Яркость', 'Light'], con: ['Kontrast', 'Контраст', 'Contrast'], warm: ['Iliqlik', 'Тепло', 'Warmth'], sat: ['Rang kuchi', 'Насыщенность', 'Colour'],
  sh: ['Soyalar', 'Тени', 'Shadows'], hi: ["Yorug‘ joylar", 'Света', 'Highlights'], fade: ['Xiralik', 'Выцветание', 'Fade'], grain: ['Donadorlik', 'Зерно', 'Grain'], vig: ['Chetlar', 'Виньетка', 'Edges'],
  asl: ['Asl', 'Оригинал', 'Original'], registon: ['Registon', 'Регистан', 'Registan'], ipak: ['Ipak', 'Шёлк', 'Silk'], choy: ['Choy', 'Чай', 'Tea'], kech: ['Kech', 'Вечер', 'Evening'], bozor: ['Bozor', 'Базар', 'Bazaar'], oqqora: ['Oq-qora', 'Ч/б', 'Mono'],
  bNone: ["Yo‘q", 'Нет', 'None'], bWhite: ['Oq', 'Белая', 'White'], bBlack: ['Qora', 'Чёрная', 'Black'], bPaper: ["Qog‘oz", 'Бумага', 'Paper'],
  shutter: ['Suratga olish', 'Снять фото', 'Take photo'], photos: ['Rasmlar', 'Фото', 'Photos'], prev: ['Oldingi', 'Предыдущее', 'Previous'], next: ['Keyingi', 'Следующее', 'Next'],
};
const order = ['uz', 'ru', 'en'];
let lang = 'en';
export const setLang = l => { lang = order.includes(l) ? l : 'en'; };
export const getLang = () => lang;
export const t = key => W[key]?.[order.indexOf(lang)] ?? key;
export const guessLang = () => (navigator.languages ?? [navigator.language]).map(l => l.slice(0, 2)).find(l => order.includes(l)) ?? 'en';
