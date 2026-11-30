/**
 * Image pools for AI Chef recipes. Every URL is copied VERBATIM from the core seed recipes
 * (src/lib/seed/data/recipes.ts) and only uses hosts on the CSP allow-list: images.pexels.com, media.istockphoto.com.
 * A test asserts that each URL below appears in the seed data.
 */
const pexels = (id: number): string => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=800`;

export const CHEF_IMAGES = {
  pancakes: pexels(376464),
  avocadoToast: pexels(1351238),
  caesar: pexels(2097090),
  stirFry: pexels(262897),
  carbonara: pexels(1527603),
  greenCurry: pexels(699953),
  smoothieBowl: pexels(1099680),
  risotto: pexels(6419720),
  greekSalad: pexels(1213710),
  tacos: 'https://media.istockphoto.com/id/1333647378/photo/homemade-american-soft-shell-beef-tacos.jpg?s=612x612&w=0&k=20&c=ZHhpFNbH_BO4MaXzmcKLjC4cPRptdXlp6IVUfs1sBEs=',
  lavaCake: 'https://media.istockphoto.com/id/544716244/photo/warm-chocolate-lava-cake-with-molten-center-and-red-currants.jpg?s=612x612&w=0&k=20&c=i1rRa1x7D1pu-INKabmC21BaU9MC8ZRQdcC7dBLdzUo=',
  bananaBread: 'https://media.istockphoto.com/id/1147312072/photo/banana-bread-loaf-on-wooden-table.jpg?s=612x612&w=0&k=20&c=BWw5Ew5UhpFimfd6_VkfWXPBpuI0XFpm2Yp90C12Oi4=',
  tikka: 'https://media.istockphoto.com/id/1735060474/photo/delicious-creamy-chicken-tikka-masala-surrounded-by-ingredients-close-up-in-a-bowl-horizontal.jpg?s=612x612&w=0&k=20&c=85b5F6-g_zxCWaoccAtMyokWho4L1XdNybUBJZyqszk=',
  buddha: 'https://media.istockphoto.com/id/878734076/photo/healthy-organic-tofu-and-rice-buddha-bowl.jpg?s=612x612&w=0&k=20&c=RE8aZvjQEsr9r3x07IO5HWbaB2PW6xJC-7D9TnjSs9g=',
  lassi: 'https://media.istockphoto.com/id/1365859011/photo/drink-mango-lassi-in-two-glasses-on-rustic-concrete-table-with-fresh-ripe-cut-manfo-from-above.jpg?s=612x612&w=0&k=20&c=uHnr_0raQDe2sgUYHdP5GSa2raaj3ILG4m1cmFHtVJA=',
  caprese: 'https://media.istockphoto.com/id/1449737577/photo/pressed-and-toasted-panini-caprese-with-tomato-mozzarella-and-basil-caprese-panini-sandwich.jpg?s=612x612&w=0&k=20&c=PwBOktstNbfO0n0fXxcGkZKQpZbiB6aASl-sSw_40RA=',
  scampi: 'https://media.istockphoto.com/id/1352567176/photo/homemade-cooked-shrimp-scampi-with-pasta.jpg?s=612x612&w=0&k=20&c=tnsG6m4i8IgZ3wdJ57f8tGivJ-BQwv8OslolWq1KciI=',
  cauliflowerRice: 'https://media.istockphoto.com/id/1132523140/photo/stir-fried-cauliflower-rice-in-a-bowl.jpg?s=612x612&w=0&k=20&c=Yw8VG2C-b_UHWZRSpCQNra88cwW-W-sW8z7TkKmI-oE=',
} as const;

export type ChefImageKey = keyof typeof CHEF_IMAGES;

/** First matching rule wins; the variant inside a pool is chosen by a hash of the title (deterministic). */
export const DISH_RULES: { re: RegExp; pool: ChefImageKey[] }[] = [
  { re: /\b(pasta|spaghetti|penne|macaroni|lasagna|linguine|noodles?)\b/, pool: ['carbonara', 'scampi'] },
  { re: /\b(fish|prawns?|shrimps?|seafood)\b/, pool: ['scampi'] },
  { re: /\b(curry|masala|gravy|dal|korma|sabzi|stew|kadhi|sambar|rasam|paneer)\b/, pool: ['tikka', 'greenCurry'] },
  { re: /\b(stir fry|stir|wok|fried rice|manchurian|saute|sauteed|bhurji)\b/, pool: ['stirFry', 'cauliflowerRice'] },
  { re: /\b(salad|slaw|raita|chaat|sprouts?)\b/, pool: ['greekSalad', 'caesar', 'buddha'] },
  { re: /\b(bowl|quinoa|grain|poke)\b/, pool: ['buddha', 'greekSalad'] },
  { re: /\b(rice|pulao|biryani|khichdi|risotto|pilaf)\b/, pool: ['risotto', 'cauliflowerRice'] },
  { re: /\b(tacos?|wraps?|burritos?|quesadillas?|rolls?)\b/, pool: ['tacos'] },
  { re: /\b(sandwich|toast|panini|bruschetta|sub)\b/, pool: ['caprese', 'avocadoToast'] },
  { re: /\b(pancakes?|crepes?|dosa|chilla|cheela|omelettes?|omelets?|eggs?|waffles?)\b/, pool: ['pancakes', 'avocadoToast'] },
  { re: /\b(cake|brownie|chocolate|pudding|halwa|kheer|dessert|ladoo|cookies?)\b/, pool: ['lavaCake', 'bananaBread'] },
  { re: /\b(smoothie|lassi|shake|juice|drink|chai|cooler|milkshake)\b/, pool: ['lassi', 'smoothieBowl'] },
  { re: /\b(soup|broth|shorba)\b/, pool: ['greenCurry', 'tikka'] },
];

export const CATEGORY_POOLS: Record<string, ChefImageKey[]> = {
  Breakfast: ['pancakes', 'avocadoToast'],
  Lunch: ['greekSalad', 'buddha'],
  Dinner: ['stirFry', 'tikka'],
  Snack: ['caprese', 'tacos'],
  Dessert: ['lavaCake', 'bananaBread'],
  Beverage: ['lassi', 'smoothieBowl'],
};

/** Last resort (same fallback the UI uses for broken images). */
export const FALLBACK_CHEF_IMAGE = pexels(1640777);
