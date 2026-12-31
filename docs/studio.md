# Studio

Studio is the video editor inside Reelforge, between Scenes and Export. It works without an AI connection and without the internet; an AI only adds the assistant and redrawing scenes.

## Using it

- **Open**: any video with drawn scenes opens at once. A video that is not drawn yet offers to draw it. A video whose scenes were not kept opens from its finished file, and an empty one starts from your own files.
- **Left**: media, scenes, text, sound, subtitles, effects, transitions. **Middle**: the picture; drag, resize, turn and crop on it. **Right**: the settings of what is selected, and the assistant. **Below**: the timeline.
- **Keys**: Space plays, S splits, Delete removes, arrows move one frame (Shift: one second), I and O set the start and end, K adds a keyframe, + and - zoom, V held down talks, Command Z undoes. Hold Option while dragging to ignore snapping. Escape gives a drag up.
- **Notes**: draw, circle, arrow, highlight, mark an object, or mark a stretch of time. A note remembers its moment, its place and its scene. Notes stay out of the exported video unless "Show this note in the finished video" is on.
- **Assistant**: type or speak. Several requests in one sentence are fine, and so are corrections ("actually undo the zoom"). Common requests are understood on this computer; the rest goes to the AI writer chosen in Settings.
- **Voice**: only in the Mac app. macOS turns the speech into words on this Mac; no sound leaves it. The Mac asks once for the microphone and for speech recognition.

Characters and objects inside a scene are part of one drawing, not layers. "Move this character" therefore has the AI redraw that one scene, which takes minutes, while the other scenes stay as they are. Editing goes on meanwhile.

## How it works

| Part | File |
| --- | --- |
| Timeline data and every editing command (`apply`) | `web/components/editor/studio/timeline.ts` |
| Drawing one moment | `studio/draw.ts` |
| Playing it | `studio/player.ts` |
| Requests understood without an AI, and live phrases | `studio/phrases.ts` |
| Assistant, voice, state | `studio/useAssistant.ts`, `useVoice.ts`, `useStudio.ts` |
| Clips to play, imports, AI requests | `api/studio.go` |
| Light copies, imports, export | `worker/studio.py`, `worker/compose.mjs` |
| Speech on the Mac | `desktop/Speech.swift` |

- **One set of commands.** Buttons, drags, typed and spoken requests all go through `apply`, which checks everything and either makes the whole change or none of it. Each is one undo step.
- **One drawing.** The preview and the export both use `draw.ts`, so they show the same thing. The export runs it in a locked browser page with no network.
- **Nothing is overwritten.** The timeline is saved in the video (`state.studio`, version 2) and scenes and imported files stay as they were. Data from the first Studio is brought over when a video opens.
- **Only what changed is made again.** Scenes are cached by what they are made of. The export is cut into pieces, each kept by its content. Pieces with nothing moving over them are not drawn at all.
- **Late AI answers.** An answer is dropped when the person changed the same thing meanwhile. Otherwise its times move along with clips that shifted.
- **Crashes.** Unsaved edits are also kept in the browser and come back when the video opens again.

## What the AI receives

The request, the timeline (clips, times, spoken words), notes, the selection and the playhead. With "Let ... see the current picture" on, also one small picture of the frame. Imported files and sound are never sent.

## Limits

- One file is at most 4 GB and one hour. Through the web version it is 20 MB, because the file passes through the server on its way to your computer. The server does not keep it. The picture stays inside the limits of the video's own shape and size.
- Object marks say where something is. They do not follow it as it moves.
- Voice understands the Mac's own language when macOS can do that offline, otherwise English. Taglish depends on what macOS recognises.

## Credits

These MIT-licensed projects were studied for Studio. Their ideas were used; none of their source code is included.

- [FreeCut](https://github.com/walterlow/freecut), Copyright (c) 2025: timeline layout, light copies for preview, effects and transitions
- [Freefall](https://github.com/walidboulanouar/freefall), Copyright (c) 2026: acting on finished phrases, interruption, showing listening, thinking and done
- [React Timeline Editor](https://github.com/xzdarcy/react-timeline-editor), Copyright (c) 2021 zdarcy: drag handles, snapping and ruler scale
