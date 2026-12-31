#!/usr/bin/env bash
# Installs the local voices: the OmniVoice engine, both models, and the model that checks recordings (about 8 GB). Safe to run again: it continues where it stopped.
set -euo pipefail
cd "$(dirname "$0")"
UV=$(command -v uv || echo "$HOME/.local/bin/uv")
[ -x .venv/bin/python ] || "$UV" venv --python 3.12 .venv
"$UV" pip install -q --python .venv/bin/python -r requirements.txt
get() { # repo revision folder file sha256
  local f="models/$3/$4"; mkdir -p "$(dirname "$f")"; [ -f "$f" ] && return 0
  curl -fL --retry 5 --retry-delay 3 -C - -sS -o "$f.part" "https://huggingface.co/$1/resolve/$2/$4"
  if [ -n "${5:-}" ]; then echo "$5  $f.part" | shasum -a 256 -c - >/dev/null || { rm -f "$f.part"; echo "$f arrived damaged. Run this again."; exit 1; }; fi
  mv "$f.part" "$f"
}
O=k2-fsa/OmniVoice; OR=3fc979d1cd72492cd679c5ac2611e0d7ac047ba1; F=mazodan/Omnivoice-filipino-RSLoRA-Merged; FR=7fd46d9673b91c53a69cbec6edd101b787fffa51
for f in config.json tokenizer.json tokenizer_config.json chat_template.jinja README.md audio_tokenizer/config.json audio_tokenizer/preprocessor_config.json audio_tokenizer/LICENSE; do get $O $OR original $f; get $F $FR filipino $f; done
get $F $FR filipino model.safetensors 15f5d56b8b05634e28e0563dd6ea6a4612e316f51f0965d6b3de6dd7335ec1c9
get $O $OR original audio_tokenizer/model.safetensors fe7c5e8785e0a05833e1bfc3e002ec7f55af21e306b2e7154a448c1f54ccfb0d
[ -f models/filipino/audio_tokenizer/model.safetensors ] || ln models/original/audio_tokenizer/model.safetensors models/filipino/audio_tokenizer/model.safetensors # the same file in both
get $O $OR original model.safetensors 730839316de585f4c8298ec0e1712efc10fb19c6fa4e36eb741cb8d51ebcf6aa
W=dropbox-dash/faster-whisper-large-v3-turbo; WR=0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf # listens to every recording and compares it with the script (MIT)
for f in config.json preprocessor_config.json tokenizer.json vocabulary.json; do get $W $WR whisper $f; done
get $W $WR whisper model.bin e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da
echo "The local voices are installed."
