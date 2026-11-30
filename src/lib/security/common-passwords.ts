/**
 * Most-used / most-breached passwords (lower-case, leet-normalised before lookup). Not exhaustive on purpose:
 * a small list is enough to stop the guesses credential-stuffing tools try first, and keeps the client bundle tiny
 * (this file is shared with the sign-up strength meter).
 */
const WORDS = `
password passw0rd password1 password12 password123 password1234 password12345 passwort pass pass123 pass1234 passpass
123456 1234567 12345678 123456789 1234567890 12345678910 123123 123321 1234 12345 111111 000000 121212 654321 666666 696969 7777777
qwerty qwerty1 qwerty12 qwerty123 qwertyuiop qwertyui qwe123 qwerty1234 asdfgh asdfghjkl asdf1234 zxcvbn zxcvbnm 1q2w3e4r 1q2w3e4r5t 1qaz2wsx
iloveyou iloveu ilovesex letmein welcome welcome1 welcome123 admin admin1 admin123 admin1234 administrator root toor changeme changeme123
login master hello hello123 helloworld monkey dragon sunshine princess football baseball soccer hockey batman superman spiderman
shadow michael jennifer jordan trustno1 whatever freedom flower hottie lovely cheese pepper ginger summer winter autumn spring
abc123 abc1234 abcd1234 abcdef abcdefg abcdefgh abcdefghij aaaaaa aaaaaaa aaaaaaaa zzzzzz test test123 test1234 testing testing123 guest guest123
secret secret123 secrets private default user user123 demo demo123 sample temp temp123 temporary
savora savora1 savora123 savora1234 savora12345 savora@123 savora2024 savora2025 savora2026 savoraadmin savorarecipe
recipe recipes recipe123 cooking cook cook123 kitchen kitchen123 foodie food123 mealplan chef chef123 pancake tomato masala
india india123 indian delhi mumbai bangalore chennai kolkata hyderabad pune jaipur lucknow sachin dhoni kohli cricket
krishna ganesh shiva ramram jaishreeram omnamah radhe sairam mahadev laxmi saraswati
sachin10 virat18 ms dhoni7 cricket123 bollywood
google facebook instagram twitter whatsapp youtube amazon flipkart paytm netflix microsoft apple samsung
nopassword nopass noname none null undefined number1 number123 mypassword mypass mypassword1 myname myemail
q1w2e3r4 q1w2e3 1qazxsw2 zaq12wsx qazwsx qazwsxedc zaq1zaq1 poiuytrewq lkjhgfdsa mnbvcvxz
trustme starwars matrix pokemon naruto superman1 batman123 hunter hunter2 harley ranger dallas
internet computer laptop mobile phone android iphone windows linux ubuntu
january february march april june july august september october november december
monday tuesday wednesday thursday friday saturday sunday
birthday family friends friend love lover love123 loveme forever angel angel123 baby baby123 honey sweety sweet123
college student student123 school school123 teacher university engineer engineering
p@ssw0rd p@ssword passw0rd1 pa55word pa55w0rd
qwertyuiop123 asdfghjkl123 zxcvbnm123 password!1 password@123 admin@123 welcome@123 user@123 test@123 india@123 india@1234
`;

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter(Boolean));

const LEET: Record<string, string> = { '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '8': 'b', '9': 'g' };

/** `P@ssw0rd!` -> `password` style canonical form used for the dictionary lookup. */
export function leetNormalize(input: string): string {
  return input
    .toLowerCase()
    .replace(/[01345789@$!]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z]/g, '');
}

export function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return true;
  // strip trailing digits/symbols ("Summer2026!" -> "summer") and common separators
  const stripped = lower.replace(/[\d\W_]+$/g, '');
  if (stripped.length >= 4 && COMMON_PASSWORDS.has(stripped)) return true;
  const leet = leetNormalize(password);
  if (leet.length >= 5 && COMMON_PASSWORDS.has(leet)) return true;
  return false;
}
