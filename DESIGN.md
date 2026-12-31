# Reelforge design system

The contract for every screen. Code lives in `web/app/globals.css` (tokens, layout, component classes) and `web/components/ui/` (React components). If a screen needs something that is not here, add it here first.

## Identity

Reelforge is a small film studio on someone's own computer. The interface takes its cues from an edit suite: **neutral grey walls** so the pictures keep their true colour, and a **chinagraph pencil**, the yellow grease pencil editors used to mark film. Everything is grey and ink; the only colour the interface adds is that yellow mark. The videos supply the rest.

- Quiet luxury: few elements, exact alignment, real footage, generous space.
- Swiss discipline: one typeface, one 12-column grid, left-aligned, hierarchy from size and weight.
- Plain words: "video", "style", "voice", "AI writer". Never "skill", "spec", "job", "brain", "provider" in the interface.

## Colour

True neutrals with no blue or cream tint. Light and dark are both complete; "System" is the default.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--wall` | `#ECECEA` | `#161616` | Page background |
| `--sheet` | `#F8F8F7` | `#1F1F1F` | Working surface, inputs, panels |
| `--raised` | `#FFFFFF` | `#2A2A2A` | Dialogs, sheets, menus |
| `--well` | `#E0E0DD` | `#101010` | Media wells, tracks |
| `--line` | `#D0D0CC` | `#383838` | Hairlines between rows |
| `--edge` | `#80807B` | `#7C7C78` | Input borders (3:1 or better) |
| `--ink` | `#171717` | `#F2F2F0` | Text, primary button |
| `--soft` | `#555552` | `#B3B3AE` | Secondary text (4.5:1 or better on every surface) |
| `--mark` | `#FFD21F` | `#FFD21F` | The one accent |
| `--mark-ink` | `#171717` | `#171717` | Text on the accent |
| `--bad` / `--good` / `--warn` | `#B3261E` `#1B6B3A` `#7A5200` | `#FF9A90` `#7FD6A0` `#F2C46D` | State only, always with words or an icon |

**Timeline colours** (Analytics only): `--v-write` `--v-check` `--v-fix` `--v-draw`, four hues checked for colour blindness on both walls. They always come with a legend, a spoken label and a table. Bars that compare one measure use ink.

**Accent rule.** Yellow marks *where you are* or *the one thing to do next*: the main action on a screen, the current stage, the playhead, a selection. At most one yellow button per view. Yellow never carries meaning alone and is never text or a thin border on a light surface, because it fails contrast there; pair it with ink.

## Type

One family: **Schibsted Grotesk**, drawn for a Nordic news publisher. Hierarchy comes from size and weight.

| Role | Size / line | Weight | Tracking |
|---|---|---|---|
| Display (landing) | 44 to 88 / 0.98 | 600 | -0.035em |
| Title (one per screen) | 32 / 1.1 (28 on phones) | 600 | -0.025em |
| Heading | 20 / 1.25 | 600 | -0.015em |
| Body | 16 / 1.5 | 400 | 0 |
| Interface | 15 / 1.35 | 500 | 0 |
| Small | 13 / 1.4 | 400 | 0.005em |

Nothing below 13px. Tabular figures for times, percentages and counts. Sentence case everywhere; no all-caps labels, no small label above headings. Reading width stays under 68 characters. Inputs are 16px so phones do not zoom.

## Space, shape, depth

- 4px base: 4, 8, 12, 16, 24, 32, 48, 72, 112. Tight inside a group, wide between groups.
- Rows and hairlines before boxes. No cards inside cards; no grid of identical cards unless the items are pictures.
- Radius: 3px controls, 2px media, 8px dialogs, 14px only on the top of phone sheets.
- Shadows only on things that float (dialog, sheet, menu, toast).

## Three layouts

| | Phone (under 700) | Tablet (700 to 1099) | Desktop (1100 and up) |
|---|---|---|---|
| Navigation | Bottom bar, 5 items | 84px icon rail with labels | 232px sidebar with recent videos and computer load |
| Videos | List, actions in a bottom sheet, filters in a sheet | Split view: list and detail (stacked in portrait) | Dense table, bulk actions, shortcuts, detail on the right |
| Editor | One pane, stage tabs on top, action bar at the thumb, scene details in a sheet | Scene list beside the inspector | Three columns: stages and scenes, stage, inspector |
| Targets | 48px | 44px | 36px |
| Dialogs | Bottom sheet | Centred | Centred |

Safe areas are respected on every fixed bar. The phone action bar hides while the keyboard is open.

## Components

`Button` (primary yellow, solid ink, plain outline, quiet, danger; busy state keeps its width) · `Field` (visible label, hint, inline error linked by `aria-describedby`) · `Select`, `Range`, `Segmented`, `Switch` · `Dialog` (native `<dialog>`; a sheet on phones) · `Confirm` (names the thing and the consequence; the safe choice has focus) · `Toast` (polite, with Undo where it can be undone) · `Notice` (problem plus the way out) · `Empty` · `Skeleton` · `Progress` · `Icon` (one 1.6px stroke set, no emoji or typed glyphs) · `Command` (⌘K).

Every interactive component has default, hover, focus-visible, active, disabled and busy states.

## Motion

160ms for state, 240ms for sheets and dialogs, `cubic-bezier(.2,.8,.2,1)`. Motion shows what changed; there are no entrance animations on scroll. Previews play on hover, focus or tap, and one selected preview may loop. `prefers-reduced-motion` turns off all of it, including autoplay.

## Writing

Buttons say what happens ("Make video", "Delete 3 videos"). The word stays the same through the flow. Errors say what went wrong and what to do. No apologies, no exclamation marks, no invented numbers.

## Decisions and why

- Impeccable and Taste lead. Impeccable's "operate" mode governs the app, "persuade" the landing page.
- Impeccable asks for a design direction vote before building; the owner asked for decisions to be made here, so this file is the decision.
- `landing-pages` asks for testimonials and social proof. There are none, so the page shows real output instead.
- Style samples show how a style moves. A video never reuses them: the AI animates every scene from the story, and the sample is only a reference. The interface says so wherever a sample appears.
- A scene that has not been drawn yet is an empty frame with the words "Not drawn yet", never a stand-in picture.
- The web version uses the same screens. When the computer is off, the page keeps its place and says what to open.
- Nine wizard steps became four stages (Idea, Script, Scenes, Export; Studio came later), because type, style, topic and settings are one decision, and voice belongs beside the words it reads.

## Studio

- The editing room itself: rail and panel on the left, a black surround for the picture, settings and assistant on the right, timeline below. The main menu shrinks to icons so the picture gets the room.
- Yellow means "this one": the selected clip, its handles, the tool in use, the playhead and the snap line. Nothing else is yellow except the one next step, Continue to export.
- Clips show their own pictures and loudness, not colours that need a legend. Sound is a line, text shows its words.
- The timeline ruler counts seconds and frames in the figures face, so numbers do not move while playing.
- The assistant always says its state in words (Listening, Thinking, Editing, Done), and each answer has its own Undo.
- Tablet: settings and assistant move under the timeline. Phone: the picture stays on top, and adding, changing and asking are tabs below the timeline. Subtitles too narrow to press are left to the Subtitles panel.
