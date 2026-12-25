# Uv's Chat Box

A Windows desktop app that runs your **VRChat chatbox** over OSC: what you're
listening to, the time, your status, your headset and tracker batteries, and
anything you type — kept fresh while you play.

**⬇ [Download the latest version](https://github.com/Uv2x/Uvs-ChatBox/releases/latest)** · **💬 Contact:** Discord `Uv2x`

<p align="center">
  <img src="docs/screenshots/control.png" alt="Uv's Chat Box: the Control screen in the Prism theme, sending live" width="900">
</p>

| Now Playing | Status | 10 themes |
| --- | --- | --- |
| ![Now Playing page in the Maison theme](docs/screenshots/now-playing.png) | ![Status tab in the Noir theme](docs/screenshots/status.png) | ![Theme picker in Ivory](docs/screenshots/themes.png) |

---

## Features

**Chatbox**
- Type and send messages with a live preview and a 144-character counter
  (counted the way VRChat does, so an emoji uses 2).
- 📄 **Long messages** are shown in pages instead of being cut off, and a meter
  shows how full your chatbox is.
- 27 ready-made statuses with emoji, pinned lines that rotate, Keep alive, and
  scheduled statuses (e.g. "Sleeping" at 23:00).
- 🖋️ **Bubble Lab**: dress up your text. Ready-made outfits, frames (some move,
  or make one from your own emoji), fonts, bold, underlined or glitchy letters,
  and a **Surprise me** button. Your look goes on every line and stays the same
  when the song or your status changes.
- 💊 **Pill chatbox** (in Bubble Lab): a slimmer bubble in VRChat, almost half as
  tall with one line of text. It's a trick, so a VRChat update could stop it.
- 🎲 **Chatbox Games**: roll dice, flip a coin, ask the magic 8 ball, or play
  truth or dare, with your own truths and dares if you like.

**Live lines** — each one can be turned on, reordered and reworded
- **Now Playing** from any Windows music app, with a progress bar and live
  synced lyrics (LRCLib).
- Clock and timezones (with day/night icons), weather, session timer, custom
  text.
- 🗺️ **World & Players**: the world you're in and how many people are there.
- PC components (CPU / GPU / RAM / VRAM) and network speed.
- 📶 **Ping** to the region of the VRChat instance you're in (or your
  internet connection, or a server you pick).
- **Battery** of your headset, controllers and trackers from SteamVR (Quest
  over Link, Index, Vive, SlimeVR…), named by body position.
- Mute / deafen alerts and **Smart AFK**: VRChat's own AFK flag, your headset
  being worn and keyboard/mouse idle combined, with an optional AFK reply.

**Music and sounds**
- 🎶 **Music Through Mic**: play Spotify and people near you in VRChat hear it
  along with your voice. Only Spotify is sent, you set how loud it is for
  others, and it gets quieter while you talk.
- 👣 **Movement Sounds**: a sound you pick plays when you walk, run, jump,
  land, sit or crouch in VRChat, or when one of your avatar's toggles turns on.
  Play it in your headphones, or through your mic so other players hear it.
- 🪩 **Quiet in Clubs**: in club worlds your song leaves the chatbox and Music
  Through Mic stops, so you don't play over the DJ. It all comes back when you
  leave.

Playing through your mic needs a [virtual cable](#playing-sound-through-your-mic).

**Extras**
- Speech-to-text (Windows, or offline Whisper) and voice commands that can set
  a status, switch profile, clear the chatbox and more.
- ⌨️ **Keyboard shortcuts** that work while VRChat is in front: dictate, clear
  the chatbox, pause everything, or run any of your voice commands.
- ChatBox Clips: lines that show only when a condition is true.
- AI personality presets, and an optional ✨ line generator using your own
  Anthropic API key (stored encrypted, only on your PC).
- SteamVR overlay (dashboard or wrist) and auto-start when VRChat launches.
- 🔔 **Notifications in your headset**: a speech bubble with its own colour for
  each kind. You pick the place and size.
- 💧 **Water break**: a reminder to drink after every 30 minutes in SteamVR. It's
  on by default. Change the time or turn it off under VR Notifications.
- Discord Rich Presence.
- 10 themes (Noir, Ivory, Maison, Prism, Obsidian, Synthwave, Sakura, Matrix,
  Oceanic and Ember), a theme editor and custom backgrounds.

**Your VRChat sessions** (read from VRChat's log on this PC — no login)
- 👋 **Friend Alerts**: a notification in your headset (or from Windows) for
  - invites, boops and friend requests
  - people who join or leave your instance: everyone in friends and invite
    worlds, only your friends in public and group ones, or just the names you pick. Friends
    who boop or invite you are put on your list by themselves
  - friends who come online or go offline, if you connect
    [VRCX](https://github.com/vrcx-team/VRCX). It has to be running for that. The
    app only reads your friends list, who is online and (for the Activity Log)
    friends' worlds from VRCX's file on your PC.
- 📜 **Activity Log**: with the date and time, who joined or left your world,
  which worlds you went to, invites, boops and friend requests. With VRCX also
  when friends come online or go offline and which worlds they go to. Search it,
  click a name to see everything about one person, or save it as a table. Off
  until you turn it on, and kept only on your PC.
- 📊 **Session Recap**: when VRChat closes, how long you played, the worlds you
  visited, who you met and the songs you heard — with a history of past
  sessions, kept only on your PC.

**Looking after itself**
- 🆕 **What's new** appears once after each update (and from Settings).
- 🩺 **System Check** shows every outside service with a plain-English fix.
- **Auto-updates** from GitHub Releases: choose Download, then Restart to
  update. The app closes, updates and opens again, without setup pages.
- Settings backup, export and import.

There's also the code for a small iPhone companion app for standalone headsets
in [`mobile/`](mobile/). There's no download for it: you build it yourself on a
Mac.

## Install

1. Download `Uvs-Chat-Box-Setup-<version>.exe` from the
   [latest release](https://github.com/Uv2x/Uvs-ChatBox/releases/latest).
2. Run it. Updates after that arrive inside the app.
3. In VRChat, turn on OSC: **Action Menu → Options → OSC → Enabled**.

Installing over an older version by hand? Quit the app first: right-click its
icon by the clock, then **Quit**. Your settings are kept.

### "Windows protected your PC"?

That's normal for apps without a paid code-signing certificate; it doesn't
mean the file is unsafe. Click **More info → Run anyway**. To check the file
is exactly the one published, compare its hash with the `sha256` next to it on
the release page (use the version you downloaded):

```powershell
Get-FileHash "Uvs-Chat-Box-Setup-1.1.20.exe" -Algorithm SHA256
```

### The optional version with a VRChat login

The normal app has no VRChat login, and most people don't need one. If you want
Friend Alerts and the Activity Log to know all your friends without VRCX, the
release page also has `Uvs-Chat-Box-<version>-with-login.exe`.

- ⚠️ **VRChat's [Creator Guidelines](https://hello.vrchat.com/creator-guidelines)
  don't allow apps to ask for a login.** Using it could get your VRChat account
  in trouble, so it's at your own risk.
- You log in on VRChat's own page, in a window that can't leave VRChat's website.
  The app doesn't read your password. The login VRChat gives it stays on your PC,
  encrypted by Windows, and is sent only to VRChat.
- An update inside the app brings back the normal version and removes the saved
  login.

## Playing sound through your mic

Music Through Mic, and Movement Sounds when set to "Through my mic", mix your
real mic with the sound and send both to a virtual cable that VRChat uses as
its microphone.

1. You need a virtual cable. If you have Steam, its **Steam Streaming
   Microphone** works. Otherwise install the free
   [VB-Audio Virtual Cable](https://vb-audio.com/Cable/).
2. Turn the feature on and pick your mic and the cable on its page.
3. In VRChat, set the microphone to the cable the page names.
4. For the best sound, turn off **Noise Suppression** in VRChat's Audio & Voice
   settings and keep the **Mic Activation Threshold** low.

Keep the app open while VRChat uses the cable, or nobody hears you. Music
Through Mic needs Windows 11 or an up-to-date Windows 10.

## How it talks to VRChat

| Direction | Port | Used for |
| --- | --- | --- |
| App → VRChat | 9000 | `/chatbox/input` (text) and `/chatbox/typing` |
| VRChat → App | its own (OSCQuery) and 9001 | avatar parameters: `MuteSelf`, `Earmuffs`, `AFK`, `VRMode`, plus movement and your avatar's toggles for Movement Sounds |

The app tells VRChat about a port of its own (OSCQuery), so another OSC app (e.g.
VRCOSC) can keep 9001. You can turn this off on the **Connection** tab.

For a standalone Quest, set the IP on the **Connection** tab to the headset's
Wi-Fi IP. The app then only listens on port 9001, which only one app at a time can
use. System Check tells you if another one has it.

## Development

Requires Node.js 22.12+ on Windows.

```bash
npm install
npm run dev          # app with hot reload
npm run typecheck
npm run lint
npm test             # unit tests (builds first)
npm run package      # installer in release/
npm run package:login # the version with a VRChat login, in release-login/
npm run stats        # release download counts
```

Shipping a new version: see **[RELEASING.md](RELEASING.md)**.

### Project layout

| Folder | What's there |
| --- | --- |
| `src/main/` | Electron main process: OSC (`osc.ts`), chatbox composer (`formatter.ts`), actions (`engine.ts`), settings, and the services (media, lyrics, weather, battery, AFK, SteamVR, Discord, updates…) |
| `src/renderer/` | The React UI |
| `src/shared/` | Types and IPC channels shared by both |
| `native/` | C# harness for the SteamVR overlay (uses Valve's `openvr_api.cs`) |
| `tests/` | Unit tests (Node's built-in test runner) |
| `mobile/` | iPhone companion app |

## License

MIT. `native/openvr_api.cs` is Valve's OpenVR binding under the BSD 3-Clause
license (see `native/LICENSE-openvr.txt`).
