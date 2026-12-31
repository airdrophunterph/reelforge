"""How a line is said aloud. Subtitles keep the written text; the voice gets words: 1,500 pesos, 7:40 PM, BIR, 50%.
`spoken` returns one entry per written word, so the time of every spoken word can be given back to the word on screen."""
import re

ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "x x twenty thirty forty fifty sixty seventy eighty ninety".split()
ISA = "sero isa dalawa tatlo apat lima anim pito walo siyam sampu".split()
MONTHS = "January February March April May June July August September October November December".split()
BUWAN = "Enero Pebrero Marso Abril Mayo Hunyo Hulyo Agosto Setyembre Oktubre Nobyembre Disyembre".split()
UNITS = {"km": "kilometers", "kg": "kilos", "g": "grams", "m": "meters", "cm": "centimeters", "mm": "millimeters", "ml": "milliliters", "l": "liters", "kph": "kilometers per hour", "km/h": "kilometers per hour", "gb": "gigabytes", "mb": "megabytes", "hr": "hour", "hrs": "hours", "min": "minutes", "mins": "minutes", "sec": "seconds", "°c": "degrees Celsius", "k": "thousand", "x": "times"}
# said as a word, not letter by letter
WORDS = {"NASA", "UNICEF", "COVID", "PIN", "SIM", "LRT-", "PAGASA", "NEDA", "TESDA", "DOLE", "SONA", "NAIA", "CALABARZON", "OPM-", "ASAP", "FOMO", "YOLO", "WIFI", "OK", "DIY-", "HR-", "META", "GCASH", "MERALCO", "PLDT-", "EDSA", "SAAS"}
FIXED = {"&": "and", "@": "at", "+": "plus", "=": "equals", "atbp.": "at iba pa", "etc.": "etcetera", "mr.": "mister", "mrs.": "missis", "dr.": "doctor", "vs.": "versus", "vs": "versus", "brgy.": "barangay", "st.": "street", "gng.": "ginang", "g.": "ginoong", "gcash": "gee cash", "wi-fi": "wai fai", "wifi": "wai fai", "ok": "okay", "saas": "sass"}


def english(n):
    n = int(n)
    if n < 0: return "minus " + english(-n)
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + (" " + ONES[n % 10] if n % 10 else "")
    if n < 1000: return ONES[n // 100] + " hundred" + (" " + english(n % 100) if n % 100 else "")
    for size, name in ((10 ** 12, "trillion"), (10 ** 9, "billion"), (10 ** 6, "million"), (1000, "thousand")):
        if n >= size: return english(n // size) + " " + name + (" " + english(n % size) if n % size else "")


def link(w): return w + "ng" if w[-1] in "aeiou" else w + "g" if w[-1] == "n" else w + " na"


def filipino(n):
    n = int(n)
    if n < 0: return "minus " + filipino(-n)
    if n <= 10: return ISA[n]
    if n < 20: return {11: "labing-isa", 12: "labindalawa", 13: "labintatlo", 14: "labing-apat", 15: "labinlima", 16: "labing-anim", 17: "labimpito", 18: "labingwalo", 19: "labinsiyam"}[n]
    tens = {2: "dalawampu", 3: "tatlumpu", 4: "apatnapu", 5: "limampu", 6: "animnapu", 7: "pitumpu", 8: "walumpu", 9: "siyamnapu"}
    if n < 100: return tens[n // 10] + ("'t " + ISA[n % 10] if n % 10 else "")
    if n < 1000: k, r = divmod(n, 100); head = "isang daan" if k == 1 else link(ISA[k]) + " daan" if ISA[k][-1] in "aeiou" else ISA[k] + " na raan"; return head + (rest(r) if r else "")
    for size, name in ((10 ** 9, "bilyon"), (10 ** 6, "milyon"), (1000, "libo")):
        if n >= size: k, r = divmod(n, size); return link(filipino(k)) + " " + name + (rest(r, name) if r else "")


def rest(r, after="daan"): return ("'t " if after == "libo" else " at ") + filipino(r)


def year(y): return (english(y // 100) + " " + (english(y % 100) if y % 100 > 9 else "oh " + ONES[y % 100] if y % 100 else "hundred")) if y // 100 != 20 or y % 100 > 9 else english(y)


def number(s, fil):
    s = s.replace(",", ""); whole, _, dec = s.partition("."); say = filipino if fil else english
    return say(whole or 0) + (" point " + " ".join(ONES[int(c)] for c in dec) if dec else "")


def ordinal(n):
    w = english(n).split(" "); last = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"}
    w[-1] = last.get(w[-1]) or (w[-1][:-1] + "ieth" if w[-1].endswith("y") else w[-1] + "th"); return " ".join(w)


NUM = r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"
SCALE = {"k": "thousand", "m": "million", "b": "billion"}


def one(core, before, after, fil):
    """One written word without the punctuation around it. None: say it as it is written."""
    low = core.lower()
    if low in FIXED: return FIXED[low]
    if m := re.fullmatch(rf"(₱|php|p|\$|us\$|€|£)({NUM})([kmb])?", low):
        unit = {"$": "dollars", "us$": "dollars", "€": "euros", "£": "pounds"}.get(m[1], "piso" if fil else "pesos"); amount = m[2].replace(",", ""); whole, _, dec = amount.partition(".")
        if m[3]: return number(m[2], False) + " " + SCALE[m[3]] + " " + unit
        if len(dec) == 2:
            cents = int(dec); head = number(whole, fil); return (link(head) + " piso" if fil and unit == "piso" else head + " " + unit) + (" and " + english(cents) + (" centavos" if unit in ("piso", "pesos") else " cents") if cents else "")
        word = number(m[2], fil); one_ = unit if whole != "1" or dec else {"pesos": "peso", "dollars": "dollar", "euros": "euro", "pounds": "pound"}.get(unit, unit)
        return (link(word) if fil and unit == "piso" else word) + " " + one_
    if m := re.fullmatch(r"(\d{1,2}):(\d\d)(am|pm)?", low):
        h, mi = int(m[1]), int(m[2]); return english(h) + ("" if not mi and (m[3] or re.match(r"[ap]\.?m", after.lower())) else " o'clock" if not mi else " oh " + ONES[mi] if mi < 10 else " " + english(mi)) + ({"am": " ay em", "pm": " pi em"}.get(m[3], ""))
    if m := re.fullmatch(r"(\d{1,2})(am|pm)", low): return english(m[1]) + {"am": " ay em", "pm": " pi em"}[m[2]]
    if low in ("am", "a.m.", "a.m") and re.search(r"\d$", before): return "ay em"
    if low in ("pm", "p.m.", "p.m") and re.search(r"\d$", before): return "pi em"
    if m := re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", low):
        if 1 <= int(m[1]) <= 12: return f"{MONTHS[int(m[1]) - 1]} {english(m[2])}, {year(int(m[3]))}"
    if m := re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)", low):
        if 1 <= int(m[2]) <= 12: return f"{MONTHS[int(m[2]) - 1]} {english(m[3])}, {year(int(m[1]))}"
    if m := re.fullmatch(rf"({NUM})%", low): return number(m[1], False) + " percent"
    if m := re.fullmatch(r"(\d+)(st|nd|rd|th)", low): return ordinal(m[1])
    if m := re.fullmatch(r"ika-?(\d+)", low): return "ika-" + filipino(m[1])
    if m := re.fullmatch(r"(\d{4})s", low): return year(int(m[1])) + "s"
    if re.fullmatch(r"09\d{9}|\+639\d{9}", low): return " ".join(ONES[int(c)] for c in low if c.isdigit())
    if m := re.fullmatch(rf"({NUM})(km/h|°c|[a-z]+)", low):
        if m[2] in UNITS: return number(m[1], False) + " " + UNITS[m[2]]
    if m := re.fullmatch(rf"({NUM})[-–]({NUM})", low): return number(m[1], fil) + (" hanggang " if fil else " to ") + number(m[2], fil)
    if re.fullmatch(NUM, low):
        n = low.replace(",", "")
        if re.fullmatch(r"(1[1-9]|20)\d\d", low): return year(int(n))
        if re.fullmatch(r"\d{1,2}", low) and before.strip(",.") in MONTHS + BUWAN and not (before == "May" and after.lower() == "na"):  # "May 25 na bata" is not a date
            return english(n)
        return number(low, fil)
    if re.fullmatch(r"[A-Z]{2,5}s?", core) and core.rstrip("s") not in WORDS and core not in WORDS:
        return " ".join(core.rstrip("s")) + ("s" if core.endswith("s") else "")
    if m := re.fullmatch(r"([A-Z]{1,4})-?(\d+)", core): return " ".join(m[1]) + " " + english(m[2])
    if re.fullmatch(r"(https?://)?([\w-]+\.)+[a-z]{2,}", low): return re.sub(r"^https?://(www\.)?", "", low).replace(".", " dot ").replace("-", " dash ")
    return None


# "nag-sale", "naka-live": the voice says the second word right when it stands alone (10 of 10 tries, against about half).
# Before a vowel the hyphen stays, because it is a real stop in Filipino: "mag-aral" is not "magaral".
MIXED = re.compile(r"^(\W*(?:nag|mag|na|naka|maka|naki|maki|i|ni|pa|pag|nagpa|magpa|ipa|nagka|magka|pinag|kaka|nagla))-([b-df-hj-np-tv-z])", re.I)


def spoken(text, language="", lexicon=None):
    """[(written word, what is said)] for a line. `lexicon` is {written, any case: said} and wins over every rule."""
    lex = {k.lower(): v for k, v in (lexicon or {}).items() if k.strip() and v.strip()}; fil = language.lower() in ("filipino", "tagalog")
    words = text.split(); out = []; i = 0; longest = max((len(k.split()) for k in lex), default=0)
    while i < len(words):
        hit = None
        for n in range(min(longest, len(words) - i), 0, -1):  # an entry can be more than one word
            part = " ".join(words[i:i + n]); m = re.fullmatch(r"([^\w₱$]*)(.*?)([^\w%]*)", part, re.S)
            if m and m[2].lower() in lex: hit = (n, m[1] + lex[m[2].lower()] + m[3]); break
        if hit:
            out.append((words[i], hit[1])); out += [(w, "") for w in words[i + 1:i + hit[0]]]; i += hit[0]; continue
        w = words[i]; before = words[i - 1] if i else ""; after = words[i + 1] if i + 1 < len(words) else ""
        if w.lower() in FIXED: said = FIXED[w.lower()]
        else:
            m = re.fullmatch(r"([\"'“‘(\[¿¡]*)(.*?)([\"'”’)\],.!?…:;—–-]*)", w, re.S); core = m[2]; got = one(core, before, after, fil) if core else None
            said = w if got is None else m[1] + got + m[3]
            if got is None and language.lower() in ("filipino", "tagalog", "taglish"): said = MIXED.sub(r"\1 \2", said)
        if said in ("—", "–", "-", "|", "•", "*"): said = ","
        out.append((w, said)); i += 1
    return out


def hush(pairs, who):
    """A line written as "Nanay: Diyos ko!" keeps the name in the text, but the name is not said."""
    n = len(who.split()) if who else 0
    if n and len(pairs) > n and " ".join(p[0] for p in pairs[:n]).lower() == who.lower() + ":": return [(w, "") for w, _ in pairs[:n]] + pairs[n:]
    return pairs


def join(pairs): return re.sub(r"\s+([,.!?…;:])", r"\1", " ".join(s for _, s in pairs if s)).strip()


def bare(s):
    """A word as it sounds, roughly: enough to compare what was heard with what was written."""
    s = re.sub(r"[^\w]", "", s.lower()); s = s.translate(str.maketrans("áàâäéèêëíìîïóòôöúùûüñ", "aaaaeeeeiiiioooouuuun"))
    for a, b in (("ph", "f"), ("ck", "k"), ("qu", "kw"), ("x", "ks"), ("c", "k"), ("z", "s"), ("v", "b"), ("f", "p"), ("j", "dy"), ("oo", "u"), ("ee", "i"), ("o", "u"), ("e", "i"), ("yung", "iyung"), ("iiyung", "iyung")): s = s.replace(a, b)
    return re.sub(r"(.)\1+", r"\1", s)
