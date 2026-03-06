// Passport centers abroad
export const CENTERS = {
  // 🇨🇦 Canada
  'toronto': {
    id: 'toronto',
    name: 'Торонто',
    address: '97 Six Point Rd, Etobicoke, ON M8Z 2X3',
    country: 'Канада',
    flag: '🇨🇦',
    url: 'https://toronto.pasport.org.ua',
  },

  // 🇵🇱 Poland
  'warszawa': {
    id: 'warszawa',
    name: 'Варшава',
    address: 'Al. Jerozolimskie, 179',
    country: 'Польща',
    flag: '🇵🇱',
    url: 'https://warszawa.pasport.org.ua',
  },
  'krakow': {
    id: 'krakow',
    name: 'Краків',
    address: 'Pawia 5, 31-154 Kraków',
    country: 'Польща',
    flag: '🇵🇱',
    url: 'https://krakow.pasport.org.ua',
  },
  'gdansk': {
    id: 'gdansk',
    name: 'Гданськ',
    address: 'Aleja Grunwaldzka, 415',
    country: 'Польща',
    flag: '🇵🇱',
    url: 'https://gdansk.pasport.org.ua',
  },
  'wroclaw': {
    id: 'wroclaw',
    name: 'Вроцлав',
    address: 'plac Grunwaldzki 22, 50-363',
    country: 'Польща',
    flag: '🇵🇱',
    url: 'https://wroclaw.pasport.org.ua',
  },

  // 🇩🇪 Germany
  'berlin': {
    id: 'berlin',
    name: 'Берлін',
    address: 'Am Treptower Park 14',
    country: 'Німеччина',
    flag: '🇩🇪',
    url: 'https://berlin.pasport.org.ua',
  },
  'cologne': {
    id: 'cologne',
    name: 'Кельн',
    address: 'Händelstraße 25-29',
    country: 'Німеччина',
    flag: '🇩🇪',
    url: 'https://cologne.pasport.org.ua',
  },
  'munich': {
    id: 'munich',
    name: 'Мюнхен',
    address: 'Heinrich-Wieland-Straße 5',
    country: 'Німеччина',
    flag: '🇩🇪',
    url: 'https://munich.pasport.org.ua',
  },

  // 🇨🇿 Czech Republic
  'prague': {
    id: 'prague',
    name: 'Прага',
    address: 'Michelská, 1552/58',
    country: 'Чехія',
    flag: '🇨🇿',
    url: 'https://prague.pasport.org.ua',
  },

  // 🇸🇰 Slovakia
  'bratislava': {
    id: 'bratislava',
    name: 'Братислава',
    address: 'Prievozská 5434/6A',
    country: 'Словаччина',
    flag: '🇸🇰',
    url: 'https://bratislava.pasport.org.ua',
  },

  // 🇪🇸 Spain
  'madrid': {
    id: 'madrid',
    name: 'Мадрид',
    address: 'C. Adolfo Bioy Casares, 2',
    country: 'Іспанія',
    flag: '🇪🇸',
    url: 'https://madrid.pasport.org.ua',
  },
  'valencia': {
    id: 'valencia',
    name: 'Валенсія',
    address: 'Av. de Pius XII, 2, local 117',
    country: 'Іспанія',
    flag: '🇪🇸',
    url: 'https://valencia.pasport.org.ua',
  },
  'barcelona': {
    id: 'barcelona',
    name: 'Барселона',
    address: 'Av. del Segle XXI, 6, 08840',
    country: 'Іспанія',
    flag: '🇪🇸',
    url: 'https://barcelona.pasport.org.ua',
  },

  // 🇮🇹 Italy
  'milan': {
    id: 'milan',
    name: 'Мілан',
    address: 'Via Eugenio Curiel, 25, Rozzano',
    country: 'Італія',
    flag: '🇮🇹',
    url: 'https://milan.pasport.org.ua',
  },

  // 🇧🇬 Bulgaria
  'varna': {
    id: 'varna',
    name: 'Варна',
    address: 'бул. Владислав Варненчик 186',
    country: 'Болгарія',
    flag: '🇧🇬',
    url: 'https://varna.pasport.org.ua',
  },

  // 🇲🇩 Moldova
  'chisinau': {
    id: 'chisinau',
    name: 'Кишинів',
    address: 'Bd.Stefan cel Mare si Sfant, 8',
    country: 'Молдова',
    flag: '🇲🇩',
    url: 'https://chisinau.pasport.org.ua',
  },
};

// Helpers
export const getAllCenters = () => Object.values(CENTERS);
export const getCenter = (id) => CENTERS[id];
export const getCenterIds = () => Object.keys(CENTERS);

// Group by country for display
export const getCentersGroupedByCountry = () => {
  const order = ['Канада', 'Польща', 'Німеччина', 'Чехія', 'Словаччина', 'Іспанія', 'Італія', 'Болгарія', 'Молдова'];
  const grouped = {};

  for (const center of Object.values(CENTERS)) {
    if (!grouped[center.country]) {
      grouped[center.country] = [];
    }
    grouped[center.country].push(center);
  }

  // Return in order
  const result = {};
  for (const country of order) {
    if (grouped[country]) {
      result[country] = grouped[country];
    }
  }
  return result;
};
