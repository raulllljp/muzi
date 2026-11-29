# Third-party software and models in Muzi

Muzi is free software under the **GNU General Public License v3.0** (see `LICENSE`).
It is built on the work of others; thank you. Full licence texts ship with each
package (in the app's `resources` folder, and in the Python environment that
first-run setup installs under `%LOCALAPPDATA%\Muzi\runtime`).

## Shipped in the installer

| Component | Licence | Source |
|---|---|---|
| Electron (incl. Chromium, Node.js) | MIT (Chromium: BSD-style + others, see `LICENSES.chromium.html`) | electronjs.org |
| React, React DOM | MIT | react.dev |
| Motion | MIT | motion.dev |
| lucide-react icons | ISC | lucide.dev |
| music-metadata | MIT | github.com/Borewit/music-metadata |
| Tailwind CSS, tailwind-merge, clsx | MIT | |
| class-variance-authority | Apache-2.0 | |
| border-beam | MIT | npm: border-beam |
| Geist and Geist Mono fonts | SIL Open Font License 1.1 | vercel.com/font |
| uv (Python installer) | MIT or Apache-2.0 | astral.sh/uv |
| Rubber Band Library 4.0.0 command-line tool | GPL v2 or later | breakfastquay.com/rubberband |

UI components adapted from community examples published on 21st.dev (aurora
background, voice orb, coverflow carousel, interactive grid, progressive flux
loader). Their authors did not state a licence; they are credited in each file.
If you are an author and want your component credited differently or removed,
please open an issue.

## Downloaded by first-run setup

| Component | Licence | Source |
|---|---|---|
| CPython 3.12 (python-build-standalone) | PSF License | python.org / astral-sh |
| PyTorch 2.14.1 (CUDA 13.0 or CPU build) | BSD-3-Clause (CUDA runtime: NVIDIA EULA) | pytorch.org |
| NumPy, SciPy | BSD-3-Clause | |
| librosa | ISC | |
| soundfile (libsndfile) | BSD-3-Clause (libsndfile: LGPL-2.1) | |
| imageio-ffmpeg (FFmpeg binary) | BSD-2-Clause (FFmpeg: GPL v3 build) | |
| Demucs 4.1.0 | MIT | github.com/adefossez/demucs |
| BS-RoFormer 0.3.10 (Mel-RoFormer architecture) | MIT | github.com/lucidrains/BS-RoFormer |
| and their dependencies | various permissive licences | see `engine/uv.lock` |

## AI models (downloaded by first-run setup)

| Model | Licence | Source |
|---|---|---|
| RMVPE pitch model (`rmvpe.pt`) | MIT | huggingface.co/lj1995/VoiceConversionWebUI |
| Demucs htdemucs_ft vocals (`04573f0d`) | MIT | dl.fbaipublicfiles.com/demucs |
| Mel-Band RoFormer vocals (`MelBandRoformer.ckpt`) | MIT | huggingface.co/KimberleyJSN/melbandroformer |

Each model is checked against its SHA-256 fingerprint before use
(`src/main/runtime/manifest.ts`).
