# Hunt Mode

Puts the hunting map on a Garmin Forerunner 245 while the phone rides in your pack. The phone app
opens the normal map, follows your GPS, and sends the watch what it needs.

- `android/`: the phone app (Android 8 or newer).
- `watch/`: the watch app (Forerunner 245 and 245 Music).
- `tools/`: scripts that build the legal light table and land file, and the emulator check.

## Install

Everything is on the [latest release](https://github.com/bradlans/hunting-map/releases/latest).

**Phone**

1. Garmin Connect must be installed and paired with the watch.
2. On the phone, open the release, download `hunt-mode.apk`, and open it. Allow installs from your browser when Android asks.
3. In your normal browser on the phone, open the map where your pins already sync, then Layers and Pins, Pins, and tap **Connect the Hunt Mode app**. Tap **Connect** in the app.

**Watch**

1. Plug the watch into a computer with its USB cable. It shows up as a drive or device named GARMIN or Forerunner.
2. Copy `HuntMode.prg` into `GARMIN/APPS`. The same file works for the 245 and the 245 Music.
3. Unplug it. Hunt Mode is in the list you get when you press START.

## Use

Tap **Start hunt** on the phone, allow precise location, and put the phone in your pack. Open Hunt Mode on the watch.

| Button | Does |
| --- | --- |
| START | Marks a temporary pin where you stand |
| UP / DOWN | Next page: home, big map, wind and thermals, light and weather, land |
| BACK | Undoes a pin you just marked, otherwise goes home, then leaves |
| Hold UP | Picks which pin to point at, and the map size |

Pins from the watch stay temporary until you open the phone app and tap **Review**, then **Keep** or **Delete**.

Hunt Mode records your trail for the whole hunt, with the screen off, and draws it on the watch's big map page. After you tap **End hunt**, tap **Review** on the trail's card to keep or delete it. A kept trail is an ordinary line on your map and syncs like one. Pick the folder with care: a shared folder shares the trail.

## Update

Install the new `hunt-mode.apk` over the old one; pins and settings stay. Copy the new `HuntMode.prg` over the old one in `GARMIN/APPS`.

## Know before you rely on it

- The legal light times are the DNR's 2026 **deer** hours with its county adjustments, September 12, 2026 to January 31, 2027. Other game can have different hours. Outside those dates, or outside Michigan, the times are worked out as 30 minutes either side of the sun and the watch doesn't call them DNR.
- Land lines are approximate. "No public land mapped" doesn't prove land is private, and Hunting Access Program and Commercial Forest land isn't on the watch. Follow posted signs.
- Trails leave out rough GPS fixes and small wandering, so the distance is approximate.
- Thermals are an estimate from the time, sun, wind, cloud and slope.
- North comes from the watch's own compass. Calibrate it on the watch if it looks off.

## Build

GitHub Actions tests and builds the phone app on every change (`.github/workflows/hunt-mode.yml`).
The signing key is in the repository's secrets; a build signed with another key won't install over this one.

The watch app builds with Garmin's Connect IQ SDK: `monkeyc -f watch/monkey.jungle -d fr245 -o HuntMode.prg -y <your developer key> -r`.
`watch/demo.jungle` builds a version with made-up data that cycles through the screens in the simulator.

Each year, get the new DNR table and update `tools/make_light.py`.
