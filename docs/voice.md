# Voice: local Filipino voices and the AI Voice Director

## From topic to sound

Topic, script, voice direction, speech, check, scene timing, drawing, subtitles, mixing, final file. The scenes are timed after the voice is recorded, so a line is never cut off or sped up to fit a picture.

1. **Direct** (`api/direct.go`). The AI writer reads the whole script with its topic, audience, characters and scenes, and decides for every line: speaker, language, feeling and strength, speed, pitch, pauses, words to stress, an extra sound, a note on delivery and a wished length. The server checks each value and brings impossible ones back to what sounds natural. Lines a person set or approved are not touched.
2. **Speak** (`worker/voice.py`, `voice/server.py`). One line at a time. Numbers, pesos, dates, times, short forms and taught words are first written the way they are said (`worker/say.py`). Subtitles keep the original spelling.
3. **Check**. Every local recording is written down again by a speech recognizer on this computer and compared with the script: missing, repeated and wrong words, clipping, long silences, noise and pace. A bad line is recorded again, up to three times in all, and the best one is kept. What stays doubtful gets "Listen to this one".
4. **Time**. Scenes get the real length of the lines, the time of every word, and how open the mouth is 30 times a second (`S.when`, `S.talk`). Subtitles use the same word times.

Recordings are kept by everything they are made from. Changing one line records only that line.

## What the model does itself, and what Reelforge adds

| Asked for | OmniVoice itself | Added by Reelforge |
|---|---|---|
| Feeling | Follows the recording it speaks from | Chooses the recording of the voice in that feeling; no recording, then the nearest one |
| Strength of a feeling | No | Distance from the normal pace, pitch and loudness |
| Speed | Yes | |
| Laugh, sigh, surprise, question sounds | Yes, as tags | |
| Whisper | Only for designed voices | For other voices, a whispered recording of that voice |
| Pitch | Only when a voice is designed | Shifted afterwards, two semitones at most |
| Stress on a word | No | That word a little louder |
| Pauses | From punctuation only | Exact silence before and after the line |
| Wished length | Yes | Used only within 12 to 14 percent of the natural pace |

Nothing here measures whether a feeling is right. The check knows words, sound and pace. A person has to listen for the rest.

## Where it is in the app

Everything is in the **Script** step: the lines, who says them and how, the timeline, recording, listening and approving. In Auto Director the voice is directed by itself as soon as the AI has written the script. You can keep typing meanwhile: a line you change stays yours. Old links to a Voice step open Script.

## Who speaks

- In **Auto Director**, a Filipino or Taglish video uses the Filipino voices of this computer by itself. It keeps the service it has when the person picked a service or voice for that video (`audio.picked`), when the video sells something (Promotional, Product demo: the licence forbids it), or when those voices are not installed.
- When the voices can play characters, the script writer lets the people in the story speak for themselves (`speaker` on a sentence). Facts and steps are still told by the narrator alone. Scripts from before this keep one voice until they are written again.
- The director gets the list of voices and gives the narrator and each character a different one. A choice that is taken, unknown or of another gender is replaced by the best fitting free voice (`giveVoices`). With more speakers than voices, one is used twice.
- A voice that the person gives a character under **Characters** in the Script step is never changed.
- The scene planner and the scene writer know who says each line, so that character is on screen and moves the mouth.

## The services

| | Runs | Use | Languages |
|---|---|---|---|
| Filipino voices: OmniVoice, Filipino version | This computer | Non-commercial only | Filipino, Taglish, English |
| OmniVoice, original | This computer | Non-commercial only | Many |
| Kokoro | This computer | Any | English |
| ElevenLabs | Internet, billed by them | By your ElevenLabs plan | Many |

**Licences.** The OmniVoice weights are CC BY-NC 4.0: no ads, client work or anything that earns money. The card of the Filipino version says Apache 2.0, but it is made from the same non-commercial weights, so Reelforge treats it the same way. The part that turns sound into tokens has the Boson Higgs licence: Built with Higgs Materials licensed from Boson AI USA, Inc. The recognizer (Whisper large-v3-turbo) is MIT. Neither OmniVoice version is the default voice. Reelforge warns in the voice settings, more strongly for promotional videos.

## Voices

Ten voices come with Reelforge, each with eight recordings: normal, happy, excited, sad, angry, suspenseful, humorous and whispering. The model made them up from a description (`voice/make_voices.py`). They copy no real person.

In Settings, Voice you can make a new voice from a description, or copy a real one from a sound file. Copying needs the name of the person and a confirmation that they agreed; both are kept with the voice. Only your account can use your voices.

## Install and start

```bash
voice/fetch.sh
```

Needs about 8 GB of disk, once. After that the local voices work without the internet (the AI writer still needs it, unless you use Ollama). Reelforge starts and stops the voice program itself.

| What | Where |
|---|---|
| Models | `voice/models/filipino`, `original`, `whisper` |
| Python environment | `voice/.venv` |
| Voices that come along | `voice/voices` |
| Your voices and recordings | the data folder, `users/<account>/voices` and `audio` |

## Memory and speed

One program holds the models, does one thing at a time, and loads them at the first line. It waits when less than 2.2 GB is free, moves from the graphics chip to the processor when the chip fails, starts again after a crash, and ends before the drawing starts, or after 150 seconds without work. Drawing and speaking never run at the same time.

The optional engine was developed on a MacBook Air M4 with 16 GB. Install it from a source checkout.
