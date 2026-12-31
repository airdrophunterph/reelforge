"""How lines are said. Run: python3 tests/say.py"""
import os, sys; sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../worker")); from say import *
T = [("Taglish", "Nag-sale sila, naka-live pa!", "Nag sale sila, naka live pa!"), ("Taglish", "Mag-aral ka araw-araw.", "Mag-aral ka araw-araw."), ("English", "I-beam", "I-beam"), ("Taglish", "Php1,500 lang 'yan!", "one thousand five hundred pesos lang 'yan!"), ("Filipino", "₱1,500 lang.", "isang libo't limang daang piso lang."), ("English", "It costs $19.99.", "It costs nineteen dollars and ninety nine cents."),
 ("Taglish", "Sale hanggang 50% off!", "Sale hanggang fifty percent off!"), ("Taglish", "7:40 PM na, 2026 pa.", "seven forty pi em na, twenty twenty six pa."), ("Taglish", "Bukas ng 8:00 AM", "Bukas ng eight ay em"), ("Taglish", "Pumunta siya sa BIR at SSS.", "Pumunta siya sa B I R at S S S."),
 ("Filipino", "May 25 na bata.", "May dalawampu't lima na bata."), ("Filipino", "Noong 1998", "Noong nineteen ninety eight"), ("Taglish", "December 25, 2005", "December twenty five, two thousand five"), ("English", "The 3rd and 21st", "The third and twenty first"),
 ("Taglish", "₱20k kada buwan", "twenty thousand pesos kada buwan"), ("Taglish", "12/25/2026", "December twenty five, twenty twenty six"), ("English", "5km at 60km/h", "five kilometers at sixty kilometers per hour"), ("Taglish", "Mag-GCash ka, OK?", "Mag GCash ka, okay?"), ("English", "3.5 stars", "three point five stars"),
 ("Taglish", "Alam mo — hindi", "Alam mo, hindi"), ("Filipino", "Ika-5 na araw", "ika-lima na araw"), ("Taglish", "Text 09171234567", "Text zero nine one seven one two three four five six seven"), ("English", "skycode.com now", "skycode dot com now"), ("Taglish", "₱1 lang", "one peso lang"), ("Filipino", "400 piso", "apat na raan piso"), ("Filipino", "100", "isang daan")]
bad = 0
for lang, a, b in T:
    got = join(spoken(a, lang)); ok = got == b; bad += not ok; ok or print("FAIL", a, "->", got, "| expected", b)
assert join(hush(spoken("Aling Nena: Totoo ba?", "Taglish"), "Aling Nena")) == "Totoo ba?" and join(hush(spoken("Marco: Oo.", "Taglish"), "Nanay")) == "Marco: Oo."
lex = {"SkyCode": "iskay kowd", "Ate Luring": "Ateng Luring"}; a = spoken("Si SkyCode, at Ate Luring!", "Taglish", lex); bad += join(a) != "Si iskay kowd, at Ateng Luring!" or len(a) != 5; print(join(a))
for n in range(0, 5000): assert filipino(n) and english(n)
print(f"{len(T) + 1 - bad} of {len(T) + 1} passed"); sys.exit(bool(bad))
