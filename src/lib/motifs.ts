/**
 * Halı motifleri. Her karakter bir ilmektir; desenler buradan SVG'ye çevrilir.
 * k: koyu, r: kök boya kırmızısı, i: çivit mavisi, w: fildişi, o: hardal, d: koyu kırmızı, X: tek renk maske,
 * a: vurgu rengi, .: boş
 */
const COLORS: Record<string, string> = {
  k: "#2b1a14", r: "#8e1f1b", i: "#1f3a5f", w: "#f3e6cc", o: "#d19a3a", d: "#7b1815", X: "#000",
  a: "var(--color-accent)", // temaya göre değişir; yalnızca sayfa içi SVG'de kullanılır
};

/** Bordür: gözler (baklava) ve aralarında koç boynuzları, iki yanda diş sırası. */
const BORDER = [
  "kkkkkkkkkkkkkkkk",
  "wwkkwwkkwwkkwwkk",
  "orrrrrrrwrrrrrrr",
  "oooorrrwwwrrrooo",
  "orrorrwiiiwrrorr",
  "orrrrwiioiiwrrrr",
  "orrorrwiiiwrrorr",
  "oooorrrwwwrrrooo",
  "orrrrrrrwrrrrrrr",
  "kkwwkkwwkkwwkkww",
  "kkkkkkkkkkkkkkkk",
];

/** Haberlerin arasındaki ince göz zinciri. */
const DIVIDER = [
  ".....X......",
  "....X.X.....",
  "XXXX.X.XXXXX",
  "....X.X.....",
  ".....X......",
];

/** Zemin: ton üstüne ton sekiz köşeli yıldız ve küçük baklavalar. */
const FIELD = [
  "dr.........d.........r",
  "r.........ddd.........",
  "....ddd..dd.dd..ddd...",
  "....dddddd...dddddd...",
  "....dddd.......dddd...",
  ".....dd....d....dd....",
  ".....d....ddd....d....",
  "....dd...dd.dd...dd...",
  "...dd...dd...dd...dd..",
  "....dd...dd.dd...dd...",
  ".....d....ddd....d....",
  ".....dd....d....dd....",
  "....dddd.......dddd...",
  "....dddddd...dddddd...",
  "....ddd..dd.dd..ddd...",
  "..........ddd.........",
  "r..........d.........r",
  "dr..................rd",
];

function svg(rows: string[], ground?: string): string {
  const width = rows[0]!.length;
  let shapes = ground ? `<rect width="${width}" height="${rows.length}" fill="${ground}"/>` : "";
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/([a-zA-Z])\1*/g)) {
      shapes += `<rect x="${run.index}" y="${y}" width="${run[0].length}" height="1" fill="${COLORS[run[1]!]}"/>`;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${rows.length}" viewBox="0 0 ${width} ${rows.length}" shape-rendering="crispEdges">${shapes}</svg>`;
}

const rotate = (rows: string[]) => [...rows[0]!].map((_, x) => rows.map((row) => row[x]).join(""));

/** Çengelli göl: iç içe baklavalar ve dış kenarda çengeller. */
export function medallion(): { size: number; cells: { x: number; y: number; color: string }[] } {
  const half = 17;
  const radius = 12;
  const cells = new Map<string, string>();
  const put = (dx: number, dy: number, color: string) => {
    for (const x of [half - dx, half + dx]) for (const y of [half - dy, half + dy]) cells.set(`${x},${y}`, color);
  };
  for (let dx = 0; dx <= radius; dx++) {
    for (let dy = 0; dx + dy <= radius; dy++) {
      const d = dx + dy;
      put(dx, dy, d >= 12 ? "k" : d >= 10 ? "o" : d === 9 ? "k" : d >= 6 ? "r" : d === 5 ? "w" : d >= 2 ? "i" : "o");
    }
  }
  for (let dx = 0; dx <= radius; dx += 3) {
    const dy = radius - dx;
    // Sap dışarı çıkar, ucu yana kıvrılır.
    for (const [x, y] of dx < dy ? [[0, 1], [0, 2], [0, 3], [1, 3], [2, 3], [2, 2]] : [[1, 0], [2, 0], [3, 0], [3, 1], [3, 2], [2, 2]]) {
      put(dx + x!, dy + y!, "a");
    }
  }
  return {
    size: half * 2 + 1,
    cells: [...cells].map(([key, name]) => {
      const [x, y] = key.split(",").map(Number);
      return { x: x!, y: y!, color: COLORS[name]! };
    }),
  };
}

/** Desenleri CSS değişkeni olarak tanıtır; index.css bunları kullanır. */
export function installMotifs(): void {
  const set = (name: string, image: string) =>
    document.documentElement.style.setProperty(name, `url("data:image/svg+xml,${encodeURIComponent(image)}")`);
  set("--motif-border", svg(BORDER));
  set("--motif-border-side", svg(rotate(BORDER)));
  set("--motif-divider", svg(DIVIDER));
  set("--motif-field", svg(FIELD, COLORS.r));
}
