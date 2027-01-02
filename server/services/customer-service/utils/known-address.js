// The open map knows few of the city's building numbers. What people wrote with
// their orders fills the gap: their own words at once, somebody else's only when
// two customers named the same building at the same spot. Nothing except the
// estate and the building is ever taken from another customer.

const words = {
  hothon: "хотхон", hotkhon: "хотхон", khotkhon: "хотхон", khothon: "хотхон", horoolol: "хороолол", khoroolol: "хороолол",
  town: "таун", apartment: "апартмент", residence: "резиденс", bair: "байр", bayr: "байр", toot: "тоот", orts: "орц", orc: "орц",
  horoo: "хороо", khoroo: "хороо", duureg: "дүүрэг", gudamj: "гудамж", dawhar: "давхар", davhar: "давхар", davkhar: "давхар",
};
const sounds = [
  ["shch", "щ"], ["kh", "х"], ["sh", "ш"], ["ch", "ч"], ["ts", "ц"], ["ya", "я"], ["yo", "ё"], ["yu", "ю"], ["ye", "е"],
  ["ai", "ай"], ["ei", "эй"], ["oi", "ой"], ["ui", "уй"], ["ii", "ий"], ["a", "а"], ["b", "б"], ["c", "ц"], ["d", "д"], ["e", "э"],
  ["f", "ф"], ["g", "г"], ["h", "х"], ["i", "и"], ["j", "ж"], ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"],
  ["q", "к"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["v", "в"], ["w", "в"], ["x", "х"], ["y", "ы"], ["z", "з"],
];

// "mandal hothon 12/3r bair" -> "мандал хотхон 12/3р байр"
const inCyrillic = (text) => text.replace(/[a-z]+/gi, (word) => {
  const lower = word.toLowerCase();
  const written = words[lower] ?? sounds.reduce((result, [from, to]) => result.replaceAll(from, to), lower);
  return word[0] === lower[0] ? written : written[0].toUpperCase() + written.slice(1);
});

const edge = "(?=$|[\\s,.;·])";
const buildingPattern = new RegExp(`(?<![\\d/])(\\d{1,4})\\s?([а-пс-яөүё]?)(?:\\s?[/\\\\-]\\s?(\\d{1,3})([а-пс-яөүё]?))?\\s*(?:-?\\s*р|дугаар|дүгээр)?\\s*байр${edge}`, "i");
const estatePattern = new RegExp(`(?:^|[\\s,.;·])(хотхон|хороолол|таун|апартмент|резиденс)${edge}`, "i");
const beforeEstate = /^(.*(дүүрэг|хороо|гудамж|чөлөө|байр)|бзд|бгд|схд|сбд|худ|чд)$/i;

// The estate, building and khoroo in an address, and the rest of its last part
// (entrance, door), which belongs to this customer alone.
export function addressFacts(address) {
  const text = inCyrillic(String(address ?? "")).replace(/\s+/g, " ").trim();
  const building = buildingPattern.exec(text);
  let buildingName = "";
  if (building) {
    const [, number, letter, part, partLetter] = building;
    const name = number + letter.toUpperCase() + (part ? `/${part}${partLetter.toUpperCase()}` : "");
    buildingName = /^\d+$/.test(name) ? `${name}-р байр` : `${name} байр`;
  }

  const estate = estatePattern.exec(text);
  let estateName = "";
  if (estate) {
    const before = text.slice(0, estate.index).split(/[,;·]/).at(-1).trim().split(" ").filter(Boolean);
    const name = before.slice(before.findLastIndex((word) => beforeEstate.test(word)) + 1).join(" ");
    if (name && name.length <= 30) estateName = `${name[0].toUpperCase()}${name.slice(1)} ${estate[1].toLowerCase()}`;
  }

  const khoroo = Number(/(?<!\d)(\d{1,2})\s*-?\s*р?\s*хороо(?=$|[\s,.;·])/i.exec(text)?.[1]) || null;
  const separator = text.lastIndexOf(" · ");
  const unit = separator < 0 ? "" : text.slice(separator + 3)
    .replace(buildingPattern, "")
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter((part) => part && !estatePattern.test(part))
    .join(", ");
  return { estate: estateName, building: buildingName, khoroo, unit };
}

const metresPerDegree = 111_195;
const average = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

// rows: { userId, address, latitude, longitude }, newest first
export function knownAddress(rows, { userId, latitude, longitude }) {
  const near = rows.map((row) => ({
    userId: row.userId,
    ...addressFacts(row.address),
    metres: Math.hypot(
      (Number(row.latitude) - latitude) * metresPerDegree,
      (Number(row.longitude) - longitude) * metresPerDegree * Math.cos(latitude * Math.PI / 180),
    ),
  }));
  const mine = near.filter((row) => row.userId === userId && row.metres <= 60);
  const own = mine.find((row) => row.building) ?? mine.find((row) => row.estate || row.unit);

  const agreed = (fact, reach) => {
    const groups = new Map();
    for (const row of near) {
      if (!row[fact] || row.metres > reach) continue;
      const key = row[fact].toLowerCase();
      const group = groups.get(key) ?? groups.set(key, { name: row[fact], people: new Set(), metres: [] }).get(key);
      group.people.add(row.userId);
      group.metres.push(row.metres);
    }
    return [...groups.values()]
      .filter(({ people }) => people.size > 1)
      .sort((a, b) => average(a.metres) - average(b.metres))[0]?.name ?? "";
  };

  return {
    estate: own?.estate || agreed("estate", 120),
    building: own?.building || agreed("building", 40),
    khoroo: own?.khoroo ?? null,
    unit: own?.unit ?? "",
    own: Boolean(own?.building),
  };
}
