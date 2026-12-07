// Static reference data: cities, post categories and ski resorts.
// The front end reads all of this from /api/me (config), so edit it only here.

export const CITIES = [
  { code: 'toronto', name: '多伦多', en: 'Toronto' },
  { code: 'ottawa', name: '渥太华', en: 'Ottawa' },
  { code: 'montreal', name: '蒙特利尔', en: 'Montreal' },
  { code: 'calgary', name: '卡尔加里', en: 'Calgary' },
  { code: 'vancouver', name: '温哥华', en: 'Vancouver' },
];

export const CATEGORIES = [
  { code: 'ski', name: '滑雪', en: 'Skiing', icon: '⛷' },
];

// Canadian ski resorts within ~8 hours' drive of each city.
// `drive` = approximate driving minutes from that city's downtown (used for sorting and display).
// Sources: Snowpak, OnTheSnow, Avenue Calgary, FanVancouver, resort sites (researched Dec 2026).
export const RESORTS = [
  // Ontario
  { code: 'glen-eden', name: 'Glen Eden', drive: { toronto: 45 } },
  { code: 'hockley-valley', name: 'Hockley Valley', drive: { toronto: 60 } },
  { code: 'snow-valley', name: 'Snow Valley (Barrie)', drive: { toronto: 60 } },
  { code: 'horseshoe', name: 'Horseshoe Resort', zh: '马蹄谷', drive: { toronto: 75 } },
  { code: 'mount-st-louis', name: 'Mount St. Louis Moonstone', drive: { toronto: 90 } },
  { code: 'blue-mountain', name: 'Blue Mountain', zh: '蓝山', drive: { toronto: 135, ottawa: 300 } },
  { code: 'calabogie', name: 'Calabogie Peaks', drive: { toronto: 255, ottawa: 60 } },
  { code: 'camp-fortune', name: 'Camp Fortune', drive: { ottawa: 20 } },
  { code: 'mont-cascades', name: 'Mont Cascades', drive: { ottawa: 35 } },
  { code: 'edelweiss', name: 'Edelweiss', drive: { ottawa: 45 } },
  // Quebec
  { code: 'tremblant', name: 'Mont Tremblant', zh: '翠湖', drive: { toronto: 360, ottawa: 120, montreal: 90 } },
  { code: 'saint-sauveur', name: 'Mont Saint-Sauveur', drive: { ottawa: 120, montreal: 45 } },
  { code: 'mont-blanc', name: 'Mont Blanc', drive: { ottawa: 120, montreal: 75 } },
  { code: 'bromont', name: 'Bromont', drive: { ottawa: 150, montreal: 60 } },
  { code: 'sutton', name: 'Mont Sutton', drive: { toronto: 390, ottawa: 180, montreal: 90 } },
  { code: 'orford', name: 'Mont Orford', drive: { ottawa: 180, montreal: 90 } },
  { code: 'owls-head', name: "Owl's Head", drive: { montreal: 90 } },
  { code: 'mont-sainte-anne', name: 'Mont-Sainte-Anne', zh: '圣安妮山', drive: { ottawa: 300, montreal: 180 } },
  { code: 'stoneham', name: 'Stoneham', drive: { ottawa: 285, montreal: 180 } },
  { code: 'le-massif', name: 'Le Massif de Charlevoix', zh: '马西夫', drive: { ottawa: 330, montreal: 210 } },
  // Alberta
  { code: 'winsport', name: 'WinSport (Canada Olympic Park)', drive: { calgary: 15 } },
  { code: 'nakiska', name: 'Nakiska', drive: { calgary: 60 } },
  { code: 'norquay', name: 'Mt Norquay', zh: '诺奎', drive: { calgary: 90 } },
  { code: 'sunshine', name: 'Banff Sunshine', zh: '阳光村', drive: { calgary: 90 } },
  { code: 'lake-louise', name: 'Lake Louise', zh: '路易斯湖', drive: { calgary: 120 } },
  { code: 'castle', name: 'Castle Mountain', drive: { calgary: 180 } },
  { code: 'marmot', name: 'Marmot Basin (Jasper)', drive: { calgary: 300 } },
  // British Columbia
  { code: 'panorama', name: 'Panorama', drive: { calgary: 180 } },
  { code: 'fernie', name: 'Fernie', zh: '弗尼', drive: { calgary: 180 } },
  { code: 'kicking-horse', name: 'Kicking Horse', zh: '踢马', drive: { calgary: 195 } },
  { code: 'kimberley', name: 'Kimberley', drive: { calgary: 240 } },
  { code: 'revelstoke', name: 'Revelstoke', zh: '雷夫斯托克', drive: { calgary: 300, vancouver: 390 } },
  { code: 'red-mountain', name: 'RED Mountain', drive: { calgary: 390, vancouver: 450 } },
  { code: 'whitewater', name: 'Whitewater', drive: { calgary: 390 } },
  { code: 'silver-star', name: 'Silver Star', zh: '银星', drive: { calgary: 390, vancouver: 300 } },
  { code: 'big-white', name: 'Big White', zh: '大白山', drive: { calgary: 450, vancouver: 285 } },
  { code: 'sun-peaks', name: 'Sun Peaks', zh: '太阳峰', drive: { calgary: 480, vancouver: 255 } },
  { code: 'apex', name: 'Apex Mountain', drive: { vancouver: 270 } },
  { code: 'grouse', name: 'Grouse Mountain', zh: '松鸡山', drive: { vancouver: 30 } },
  { code: 'cypress', name: 'Cypress Mountain', zh: '柏树山', drive: { vancouver: 30 } },
  { code: 'seymour', name: 'Mt Seymour', zh: '西摩山', drive: { vancouver: 30 } },
  { code: 'sasquatch', name: 'Sasquatch Mountain', drive: { vancouver: 90 } },
  { code: 'whistler', name: 'Whistler Blackcomb', zh: '惠斯勒', drive: { vancouver: 120 } },
  { code: 'manning', name: 'Manning Park', drive: { vancouver: 165 } },
  { code: 'mt-washington', name: 'Mount Washington (Vancouver Island)', drive: { vancouver: 240 } },
];

export const OTHER_RESORT = 'other';

export const isCity = (c) => CITIES.some((x) => x.code === c);
export const isCategory = (c) => CATEGORIES.some((x) => x.code === c);
export const findResort = (code) => RESORTS.find((r) => r.code === code) || null;
