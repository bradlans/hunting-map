#!/bin/bash
# Starts the debug app on an emulator, walks a short way, connects made-up pin storage, reviews a
# made-up watch pin, and saves screenshots and the log. Fails if a step's words never appear.
mkdir -p shots; A=io.github.bradlans.huntmode; BAD=0
shot() { adb exec-out screencap -p > "shots/$1.png"; }
ui() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb exec-out cat /sdcard/u.xml > shots/ui.xml; }
where() { python3 - "$1" <<'P'
import re,sys
s=open('shots/ui.xml',encoding='utf8',errors='ignore').read()
nodes=re.findall(r'<node [^>]*>',s); w=re.escape(sys.argv[1])
# The whole label first, so "Connect" means the button and not "Connect your pins?".
for n in [n for p in ('"'+w+'"','"[^"]*'+w) for n in nodes if re.search('(text|content-desc)='+p,n,re.I)]:
    if 1:
        a,b,c,d=map(int,re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',n).groups())
        if c>a and d>b: print((a+c)//2,(b+d)//2); break
P
}
see() { for _ in 1 2 3 4 5; do ui; XY=$(where "$1"); [ -n "$XY" ] && { echo "ok: $1"; return 0; }; sleep 1; done; echo "MISSING: $1"; cp shots/ui.xml "shots/missing-$BAD.xml"; shot "missing-$BAD"; BAD=$((BAD+1)); return 1; }
tap() { see "$1" && adb shell input tap $XY && sleep 2; }
adb install -r debug.apk
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $A android.permission.$p; done
adb emu geo fix -86.0300 42.5700
adb logcat -G 8M; adb logcat -c
adb shell am start -W -n $A/.MainActivity --ez autostart true --ez testpin true
for i in $(seq 1 12); do adb emu geo fix -86.03$(printf %02d $i) 42.57$(printf %02d $i) >/dev/null; sleep 2; done
P1=$(adb shell pidof $A); shot 1-map
adb shell input keyevent KEYCODE_SLEEP; sleep 12
adb shell dumpsys activity services $A | grep -E 'isForeground|ServiceRecord' | tee shots/service-screen-off.txt
adb shell input keyevent KEYCODE_WAKEUP; sleep 1; adb shell wm dismiss-keyguard; sleep 2; shot 2-back
adb shell dumpsys activity activities | grep -m3 -E 'ResumedActivity|topResumed'
adb shell am start -W -n $A/.MainActivity >/dev/null; sleep 1
tap "Hunt mode details"; see "Pin storage"; shot 3-details; tap "Close"
# Wait for the map itself; the emulator has no signal for its first minute or so.
B=$BAD; for _ in 1 2 3; do see "Layers and Pins" && break; done; BAD=$B; see "Layers and Pins"
tap "Review"; shot 4-review; tap "Keep"; see "Marked from the watch"; shot 5-keep
# The same kind of link the map's button makes, with a made-up key.
adb shell "am start -W -c android.intent.category.BROWSABLE 'intent://setup#Intent;scheme=huntmode;package=$A;S.repo=example%2Fexample-pins;S.key=test_key_not_real_0123456789;end'"
sleep 2; see "example/example-pins"; shot 6-connect; tap "Connect"; sleep 6; shot 7-connected
tap "Hunt mode details"; see "example/example-pins"; shot 8-storage
tap "Close"
# Android closes the app while it is in the background: the hunt must come back by itself.
adb shell input keyevent KEYCODE_HOME; sleep 2; P2=$(adb shell pidof $A); adb shell run-as $A kill -9 $P2
for _ in $(seq 1 10); do sleep 3; P3=$(adb shell pidof $A); [ -n "$P3" ] && [ "$P3" != "$P2" ] && break; done; sleep 3
adb shell dumpsys activity services $A | grep -q isForeground=true && [ "$P3" != "$P2" ] && echo "ok: hunt resumed ($P2 then $P3)" || { echo "MISSING: hunt did not resume"; BAD=$((BAD+1)); }
adb logcat -d -s HuntMode:I | grep -q "resumed, start kept: true" && echo "ok: start kept" || { echo "MISSING: start kept"; BAD=$((BAD+1)); }
# Walk on, end the hunt, and save the trail as a line on the map.
N1=$(adb shell run-as $A wc -l files/trail-now.csv | awk '{print $1}')
adb shell am start -W -n $A/.MainActivity >/dev/null
for i in $(seq 1 8); do adb emu geo fix -86.02$(printf %02d $((90-i*3))) 42.5712 >/dev/null; sleep 2; done
N2=$(adb shell run-as $A wc -l files/trail-now.csv | awk '{print $1}'); echo "trail steps before restart $N1, after $N2"
[ "${N1:-0}" -ge 5 ] && [ "${N2:-0}" -gt "$N1" ] && echo "ok: trail grew across the restart" || { echo "MISSING: trail did not grow"; BAD=$((BAD+1)); }
tap "End hunt"; see "End this hunt?"; tap "End hunt"; tap "Later"; see "Hunt trail"; tap "Review"; sleep 3; shot 9-trail
tap "Keep"; see "Save line"; shot 10-trail-save; tap "Save"; sleep 3; shot 11-trail-saved
[ -z "$(adb shell run-as $A ls files/trails)" ] && echo "ok: trail handed to the map" || { echo "MISSING: trail still waiting"; BAD=$((BAD+1)); }
adb shell dumpsys activity exit-info $A | head -30 > shots/exit-info.txt
adb logcat -d -b crash -v time > shots/crash.txt
adb logcat -d -v time | grep -E 'HuntMode|HuntWatch|AndroidRuntime|chromium' | sed -E 's/test_key[a-z_0-9]*/KEY/g' > shots/log.txt
tail -40 shots/log.txt | cut -c1-240
grep -q "$A" shots/crash.txt && { echo CRASHED; cat shots/crash.txt; BAD=$((BAD+1)); }
echo "problems: $BAD"; [ "$BAD" = 0 ]
