/**
 * WAF-lite signature table (edge-safe: plain data + RegExp).
 *
 * Every pattern runs against NORMALISED text (see `normalize` in waf.ts: NFKC, repeated percent-decoding, HTML entities,
 * zero-width removal, SQL comments stripped, whitespace collapsed, lower-cased) so `%27%20OR%201%3D1`, `＜script＞` and
 * `javascript&colon;` are caught. All quantifiers are bounded - no pattern can backtrack catastrophically
 * (a test feeds each one 100 KB of pathological input).
 *
 * `weight`: a request blocks when the sum of the distinct matching weights reaches the profile threshold
 * (strict 5, standard 8). Weights below 5 never block on their own. Plain HTML such as `<b>`, quotes and `&` are NOT
 * signatures - React escaping on output is tested separately.
 */

export type WafCategory = 'sqli' | 'nosqli' | 'xss' | 'path_traversal' | 'command_injection' | 'prototype_pollution';
export type WafContext = 'value' | 'key' | 'path' | 'header' | 'secret';

export interface WafRule {
  id: string;
  category: WafCategory;
  weight: number;
  re: RegExp;
  /** contexts the rule applies to (default: value, path, header) */
  ctx?: WafContext[];
  /** match against the lower-cased RAW text instead of the normalised text */
  raw?: boolean;
  desc: string;
}

const VPH: WafContext[] = ['value', 'path', 'header'];
const KEY: WafContext[] = ['key'];

export const WAF_RULES: WafRule[] = [
  // ---------------------------------------------------------------- SQL injection
  { id: 'SQLI-01', category: 'sqli', weight: 5, re: /['"`]\s*(?:or|and)\s*['"`(]?\s*[\w'"`]{1,40}\s*(?:=|like\b|<|>)/, desc: "quote + OR/AND tautology (' or '1'='1)" },
  { id: 'SQLI-02', category: 'sqli', weight: 6, re: /\b(?:or|and)\s+['"]?\d{1,10}['"]?\s*=\s*['"]?\d{1,10}/, desc: 'numeric tautology (or 1=1)' },
  { id: 'SQLI-03', category: 'sqli', weight: 8, re: /\bunion\b(?:\s+all)?\s+select\b/, desc: 'UNION SELECT' },
  {
    id: 'SQLI-04',
    category: 'sqli',
    weight: 8,
    re: /;\s*(?:drop\s+(?:table|database|schema|user)\b|delete\s+from\b|insert\s+into\b|update\s+\w{1,40}\s+set\b|(?:alter|create|truncate)\s+(?:table|database)\b|(?:exec|execute|shutdown)\b\s*[\w(@])/,
    desc: 'stacked statement',
  },
  { id: 'SQLI-05', category: 'sqli', weight: 5, re: /['"`]\s*(?:--|#|\/\*)/, desc: "quote followed by a comment (admin'--)" },
  { id: 'SQLI-06', category: 'sqli', weight: 8, re: /\b(?:sleep|benchmark|pg_sleep|extractvalue|updatexml|load_file)\(|\bwaitfor\s+delay\b/, desc: 'time-based / error-based SQL function' },
  { id: 'SQLI-07', category: 'sqli', weight: 6, re: /\b(?:information_schema|pg_catalog|sqlite_master|sysobjects|syscolumns|mysql\.user)\b/, desc: 'schema introspection' },
  { id: 'SQLI-08', category: 'sqli', weight: 8, re: /\bxp_cmdshell\b|\binto\s+(?:out|dump)file\b/, desc: 'xp_cmdshell / INTO OUTFILE' },
  { id: 'SQLI-09', category: 'sqli', weight: 3, re: /\b0x[0-9a-f]{8,}\b|\bchar\(\s*\d{1,3}(?:\s*,\s*\d{1,3}){1,20}\s*\)/, desc: 'hex / CHAR() encoding' },

  {
    id: 'SQLI-10',
    category: 'sqli',
    weight: 8,
    re: /^\s*(?:admin|administrator|root|user|test|guest|demo)\s*['"]\s*(?:--|#|\/\*)\s*$/,
    ctx: ['secret'],
    desc: "whole-value login bypass (admin'--)",
  },

  // ---------------------------------------------------------------- NoSQL injection
  { id: 'NOSQL-01', category: 'nosqli', weight: 10, re: /^\$[a-z_]{1,30}$/, ctx: KEY, desc: 'MongoDB operator used as an object key ($ne, $gt, $where...)' },
  { id: 'NOSQL-02', category: 'nosqli', weight: 10, re: /\[\s*\$[a-z_]{1,30}\s*\]/, ctx: KEY, desc: 'bracket operator in a query key (category[$ne])' },
  {
    id: 'NOSQL-03',
    category: 'nosqli',
    weight: 8,
    re: /["']\$(?:ne|gt|gte|lt|lte|in|nin|regex|where|exists|expr|or|and|nor|not|elemmatch|function|accumulator)["']\s*:/,
    desc: 'operator object smuggled inside a string',
  },
  { id: 'NOSQL-04', category: 'nosqli', weight: 8, re: /\$where\b/, desc: '$where JavaScript' },
  { id: 'NOSQL-05', category: 'nosqli', weight: 6, re: /;\s*return\s+(?:true|1)\b|\|\|\s*['"]1['"]\s*==\s*['"]1/, desc: 'JavaScript boolean injection' },

  // ---------------------------------------------------------------- XSS
  { id: 'XSS-01', category: 'xss', weight: 8, re: /<script\b/, desc: '<script> tag' },
  { id: 'XSS-02', category: 'xss', weight: 8, re: /<\/?(?:iframe|object|embed|applet|frameset|frame|meta|base|link|form|svg|math|style|body|html|isindex|template)\b/, desc: 'dangerous HTML tag' },
  {
    id: 'XSS-03',
    category: 'xss',
    weight: 8,
    re: /(?:^|[\s"'`/<>])on(?:abort|animation\w{0,12}|auxclick|before\w{1,12}|blur|cancel|canplay\w{0,7}|change|click|close|contextmenu|copy|cut|dblclick|drag\w{0,5}|drop|durationchange|emptied|ended|error|focus\w{0,3}|formdata|hashchange|input|invalid|key\w{2,6}|load\w{0,9}|message\w{0,5}|mouse\w{2,6}|offline|online|page\w{4,6}|paste|pause|play\w{0,7}|pointer\w{2,6}|popstate|progress|ratechange|reset|resize|scroll\w{0,3}|search|seek\w{2,4}|select\w{0,5}|show|stalled|storage|submit|suspend|timeupdate|toggle|touch\w{3,6}|transition\w{0,5}|unload|volumechange|waiting|wheel|begin|end|start|finish)\s*=/,
    desc: 'inline event-handler attribute',
  },
  { id: 'XSS-04', category: 'xss', weight: 8, re: /\b(?:javascript|vbscript|livescript)\s*:/, desc: 'script URL scheme' },
  { id: 'XSS-05', category: 'xss', weight: 6, re: /data\s*:\s*(?:text\/html|image\/svg\+xml|application\/xhtml)/, desc: 'data: URL with active content' },
  { id: 'XSS-06', category: 'xss', weight: 4, re: /\bdocument\.(?:cookie|domain|write|location)|\bwindow\.(?:location|name)|\.innerhtml\b|\beval\s*\(|\batob\s*\(|\bstring\.fromcharcode|\bxmlhttprequest\b/, desc: 'DOM / script API usage' },
  { id: 'XSS-07', category: 'xss', weight: 4, re: /\bexpression\s*\(|-moz-binding|\bbehavior\s*:\s*url/, desc: 'CSS script execution' },
  { id: 'XSS-08', category: 'xss', weight: 6, re: /\b(?:srcdoc|formaction|xlink:href)\s*=/, desc: 'srcdoc / formaction attribute' },

  // ---------------------------------------------------------------- Path traversal
  { id: 'PATH-01', category: 'path_traversal', weight: 6, re: /\.\.[\\/]|[\\/]\.\.(?:[\\/]|$)|\.\.;\//, desc: 'parent directory traversal (../)' },
  { id: 'PATH-02', category: 'path_traversal', weight: 5, re: /%25(?:2e|2f|5c)|%c0%a[ef]|%c1%9c/, raw: true, desc: 'multiply-encoded traversal' },
  {
    id: 'PATH-03',
    category: 'path_traversal',
    weight: 8,
    re: /(?:^|[\\/])(?:etc[\\/](?:passwd|shadow|hosts|group)|proc[\\/]self|windows[\\/]system32|\.git(?:[\\/]|$)|\.ssh[\\/]|\.aws[\\/]|\.npmrc|\.htpasswd|wp-config\.php|web\.config)|\bboot\.ini\b|\bwin\.ini\b|\bid_rsa\b|(?:^|[\\/])\.env(?:\.[a-z0-9_-]{1,20})?(?:$|[\\/?#])/,
    desc: 'sensitive file / directory',
  },
  { id: 'PATH-04', category: 'path_traversal', weight: 8, re: /%00|\\x00|\\u0000/, raw: true, desc: 'NUL byte' },
  { id: 'PATH-05', category: 'path_traversal', weight: 7, re: /\b(?:file|php|expect|gopher|dict|jar):\/\//, desc: 'dangerous URL scheme' },

  // ---------------------------------------------------------------- Command / template / protocol injection
  {
    id: 'CMD-01',
    category: 'command_injection',
    weight: 7,
    re: /[;&|`]\s*(?:cat|ls|whoami|uname|wget|curl|nc|ncat|netcat|bash|sh|zsh|powershell|pwsh|cmd|python\d?|perl|ruby|php|rm|chmod|chown|nslookup|certutil|bitsadmin|sudo|ifconfig|ipconfig|systeminfo|tasklist|telnet)\b/,
    desc: 'shell metacharacter + command',
  },
  { id: 'CMD-02', category: 'command_injection', weight: 5, re: /\$\(\s*[^)]{1,80}\)|\$\{[^}]{1,80}\}/, desc: 'command / expression substitution' },
  { id: 'CMD-03', category: 'command_injection', weight: 4, re: /`[^`]{1,80}`/, desc: 'backtick substitution' },
  { id: 'CMD-04', category: 'command_injection', weight: 8, re: /\/bin\/(?:ba|z|da|k)?sh\b|\bcmd(?:\.exe)?\s*\/c\b|\bpowershell(?:\.exe)?\s+-/, desc: 'shell invocation' },
  { id: 'JNDI-01', category: 'command_injection', weight: 10, re: /\$\{\s*(?:jndi|env|sys|lower|upper|date|java|ctx)\s*:/, desc: 'Log4Shell-style JNDI lookup' },
  { id: 'SHELL-01', category: 'command_injection', weight: 10, re: /\(\)\s*\{\s*[:;]/, ctx: ['header', 'value'], desc: 'Shellshock' },
  { id: 'CRLF-01', category: 'command_injection', weight: 6, re: /%0d%0a|%0a%0d/, raw: true, desc: 'CRLF header injection' },
  { id: 'XXE-01', category: 'command_injection', weight: 8, re: /<!entity|<!doctype[^>]{0,200}\[/, desc: 'XML external entity' },
  { id: 'SSRF-01', category: 'command_injection', weight: 7, re: /\b169\.254\.169\.254\b|\bmetadata\.google\.internal\b/, desc: 'cloud metadata endpoint' },

  // ---------------------------------------------------------------- Prototype pollution
  { id: 'PROTO-01', category: 'prototype_pollution', weight: 10, re: /(?:^|[.[\]])(?:__proto__|constructor|prototype)(?:$|[.[\]])/, ctx: KEY, desc: '__proto__ / constructor / prototype key' },
  { id: 'PROTO-02', category: 'prototype_pollution', weight: 4, re: /__proto__/, desc: '__proto__ in a value' },
];

export { VPH as DEFAULT_RULE_CONTEXTS };

/**
 * Field names that carry a password. Passwords are only ever hashed, never interpreted, so ordinary special-character
 * passwords (`Tr0ub4dor&3'--x`, `P@$(w0rd)!`, `a;b|c`d`) must never trip the WAF.
 */
export const SECRET_KEY_RE = /^(?:password|passwd|pwd|confirmpassword|currentpassword|newpassword|oldpassword)$/i;

/**
 * The ONLY rules applied to password fields: high-confidence, multi-token attack signatures (SQL tautologies, UNION SELECT,
 * stacked statements, `<script`, `javascript:`, `onerror=`, smuggled `{"$ne"` operators, JNDI lookups, `admin'--` as a whole
 * value). Single-token rules (a lone quote, `--`, `$(`, `;`, backtick, `|`) never apply to a password.
 */
export const PASSWORD_RULE_IDS: ReadonlySet<string> = new Set([
  'SQLI-01', 'SQLI-02', 'SQLI-03', 'SQLI-04', 'SQLI-08', 'SQLI-10',
  'NOSQL-03', 'NOSQL-04',
  'XSS-01', 'XSS-03', 'XSS-04',
  'JNDI-01',
]);
