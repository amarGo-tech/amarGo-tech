// Market categories and their subcategories. Stores pick from these labels
// instead of typing their own, so every product lands under a market filter.
// The keywords place products saved with only a main category.
// Keep the names in step with the store service (catalog.service.js).
export const marketCategoryTree: Record<string, Record<string, string[]>> = {
  "Хүнс": {
    "Ундаа": ["ундаа", "кола", "жүүс", "цай", "кофе", "ус ", "газтай ус", "minute maid"],
    "Мах, махан бүтээгдэхүүн": ["мах"],
    "Сүү, сүүн бүтээгдэхүүн": ["сүү", "бяслаг", "йогурт", "өндөг", "тараг"],
    "Жимс, ногоо": ["алим", "төмс", "лууван", "үзэм", "тарвас", "жимс", "ногоо"],
    "Гурил, будаа": ["будаа", "гурил", "талх", "гоймон", "corn flakes"],
    "Амттан, зууш": ["chips", "чипс", "snickers", "maxfun", "шоколад", "зайрмаг", "бал", "самар", "боов"],
  },
  "Гэр ахуй": {
    "Гал тогоо": ["таваг", "аяга", "сав", "хутга", "cook"],
    "Унтлагын өрөө": ["орны", "дэр", "хөнжил", "алчуур"],
    "Цэвэрлэгээ": ["цэвэрлэгээ", "угаалга"],
    "Тавилга, чимэглэл": ["сагс", "тавилга", "чийдэн"],
  },
  "Хоол захиалга": {
    "Бэлэн хоол": ["бэлэн хоол", "рамен", "кимбап", "пицца", "бууз"],
    "Хөнгөн зууш": ["сэндвич", "салат", "чипс", "шоколад", "зайрмаг"],
    "Кафе, ундаа": ["ус", "кола", "кофе", "цай", "ундаа"],
  },
  "Эмийн сан": {
    "Витамин, нэмэлт": ["витамин", "омега", "дархлаа"],
    "Эмнэлгийн хэрэгсэл": ["хэмжигч", "наалт", "дусаалга"],
    "Ариутгал, хамгаалалт": ["ариутгагч", "маск"],
  },
  "Цэцгийн дэлгүүр": {
    "Тасалгааны ургамал": ["ургамал", "кактус", "орхидей"],
    "Бэлгийн багц": ["бэлгийн", "хайрцаг"],
    "Цэцгийн баглаа": ["баглаа", "алтанзул", "цэцэг"],
  },
  "Спорт бараа": {
    "Фитнес": ["иог", "дамббелл", "усны сав"],
    "Бөмбөг": ["бөмбөг"],
    "Дугуй": ["дугуй"],
    "Аялал, уулын хэрэгсэл": ["майхан", "уулын"],
    "Спорт гутал, цүнх": ["пүүз", "цүнх", "гутал"],
  },
  "Цахилгаан бараа": {
    "Чихэвч, спикер": ["чихэвч", "speaker", "спикер"],
    "Компьютерын хэрэгсэл": ["keyboard", "mouse", "camera"],
    "Цэнэглэгч, тэжээл": ["цэнэглэгч", "power bank"],
    "Гэрийн цахилгаан": ["lamp", "watch", "case", "зурагт", "хөргөгч"],
  },
  "Хувцас": {
    "Хүүхдийн хувцас": ["хүүхдийн"],
    "Гутал": ["пүүз", "гутал"],
    "Малгай, ороолт": ["малгай", "ороолт"],
    "Доод хувцас": ["өмд", "юбка"],
    "Дээд хувцас": ["футболк", "цамц", "куртик", "даашинз", "хувцас"],
  },
  "Гар утас, дагалдах": {
    "Таблет": ["tab", "ipad", "таблет"],
    "Гэр, шил хамгаалагч": ["гэр", "шил", "хамгаалагч", "case", "holder", "tripod"],
    "Цэнэглэгч, кабель": ["цэнэглэгч", "кабель", "charger", "power bank", "adapter", "адаптер"],
    "Гар утас": ["iphone", "galaxy", "утас", "esim"],
  },
  "Гоо сайхан": {
    "Үнэртэй ус": ["үнэртэй"],
    "Нүүр будалт": ["будаг", "mascara"],
    "Арьс арчилгаа": ["крем", "цэвэрлэгч", "чийгшүүлэгч", "serum", "маск"],
    "Үс, бие арчилгаа": ["шампунь", "саван"],
  },
  "Бусад": {
    "Ном, бичиг хэрэг": [],
    "Барилгын дэлгүүр": [],
    "Хүүхдийн бараа": [],
    "Амьтны бараа": [],
  },
};

export const marketCategoryLabels = Object.keys(marketCategoryTree);

export const subcategoriesOf = (category: string) => Object.keys(marketCategoryTree[category] ?? {});

export const isMarketCategory = (category: string) =>
  marketCategoryLabels.includes(category) || marketCategoryLabels.some((main) => subcategoriesOf(main).includes(category));

/** The subcategory a product belongs to under one main category, if any. */
export function subcategoryFor(main: string, category: string, name: string) {
  const subcategories = subcategoriesOf(main);
  if (subcategories.includes(category)) return category;
  const text = `${name.toLocaleLowerCase("mn")} `;
  return subcategories.find((sub) => marketCategoryTree[main][sub].some((word) => text.includes(word))) ?? "";
}
