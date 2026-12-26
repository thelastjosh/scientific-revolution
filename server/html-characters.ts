/** Characters that a web page writes as a code, such as `&eacute;` or `&#8217;`. */
import { ENTITIES, storable } from "./email/stored-text";

/** From U+00A0. These also count without a semicolon, as in browsers. */
const LATIN_1 =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro " +
  "para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil " +
  "Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave " +
  "Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml " +
  "igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute " +
  "thorn yuml";

/** From U+0100, for names from Central Europe, the Baltics, Turkey and elsewhere. A "-" has no name. */
const LATIN_A =
  "Amacr amacr Abreve abreve Aogon aogon Cacute cacute Ccirc ccirc Cdot cdot Ccaron ccaron Dcaron dcaron Dstrok dstrok " +
  "Emacr emacr - - Edot edot Eogon eogon Ecaron ecaron Gcirc gcirc Gbreve gbreve Gdot gdot Gcedil - Hcirc hcirc Hstrok " +
  "hstrok Itilde itilde Imacr imacr - - Iogon iogon Idot imath IJlig ijlig Jcirc jcirc Kcedil kcedil kgreen Lacute " +
  "lacute Lcedil lcedil Lcaron lcaron Lmidot lmidot Lstrok lstrok Nacute nacute Ncedil ncedil Ncaron ncaron napos ENG " +
  "eng Omacr omacr - - Odblac odblac OElig oelig Racute racute Rcedil rcedil Rcaron rcaron Sacute sacute Scirc scirc " +
  "Scedil scedil Scaron scaron Tcedil tcedil Tcaron tcaron Tstrok tstrok Utilde utilde Umacr umacr Ubreve ubreve Uring " +
  "uring Udblac udblac Uogon uogon Wcirc wcirc Ycirc ycirc Yuml Zacute zacute Zdot zdot Zcaron zcaron";

/** The rest of the names every browser has known since HTML 4, each with its character. */
const OTHERS =
  "Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν Xi Ξ Omicron Ο Pi Π " +
  "Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ " +
  "iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω " +
  "thetasym ϑ upsih ϒ piv ϖ fnof ƒ circ ˆ tilde ˜ sbquo ‚ bdquo „ dagger † Dagger ‡ bull • permil ‰ prime ′ Prime ″ " +
  "lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro € image ℑ weierp ℘ real ℜ trade ™ alefsym ℵ larr ← uarr ↑ rarr → darr ↓ harr ↔ " +
  "crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔ forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin ∉ ni ∋ prod ∏ sum ∑ " +
  "minus − lowast ∗ radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈ ne ≠ equiv ≡ " +
  "le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ lceil ⌈ rceil ⌉ lfloor ⌊ rfloor ⌋ lang ⟨ " +
  "rang ⟩ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦";

const named = new Map(Object.entries(ENTITIES));
const withoutSemicolon = new Set(["amp", "lt", "gt", "quot", ...LATIN_1.split(" ")]);
LATIN_1.split(" ").forEach((name, i) => named.set(name, String.fromCharCode(0xa0 + i)));
LATIN_A.split(" ").forEach((name, i) => named.set(name, String.fromCharCode(0x100 + i)));
for (const [, name, character] of Array.from(OTHERS.matchAll(/(\S+) (\S)/g))) named.set(name!, character!);

const oldWindows = new TextDecoder("windows-1252");

/** The characters behind the codes, each code read once: `&amp;lt;` is the text "&lt;". Names we don't know stay. */
export function decodeCharacters(text: string): string {
  const decoded = text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*))(;?)/gi,
    (written, decimal, hex, name, end) => {
      if (name) return (end || withoutSemicolon.has(name) ? named.get(name) : undefined) ?? written;
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      // Older pages count curly quotes and dashes the way Windows did.
      if (code >= 0x80 && code <= 0x9f) return oldWindows.decode(Uint8Array.of(code));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    },
  );
  return storable(decoded);
}
