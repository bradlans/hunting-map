#!/bin/bash
# Starts the debug app on an emulator, walks a short way, and saves screenshots and the log.
mkdir -p shots; A=io.github.bradlans.huntmode
adb install -r debug.apk
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $A android.permission.$p; done
adb emu geo fix -86.0300 42.5700
adb logcat -c
adb shell am start -n $A/.MainActivity --ez autostart true
for i in $(seq 1 14); do adb emu geo fix -86.03$(printf %02d $i) 42.57$(printf %02d $i) >/dev/null; sleep 2; done
adb exec-out screencap -p > shots/1-map.png
adb shell input keyevent KEYCODE_SLEEP; sleep 12
adb shell dumpsys activity services $A | grep -E 'isForeground|ServiceRecord' | tee shots/service-screen-off.txt
adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard; sleep 3
adb exec-out screencap -p > shots/2-back.png
adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb pull /sdcard/u.xml shots/ui.xml >/dev/null
XY=$(python3 - <<'P'
import re
s=open('shots/ui.xml').read(); m=re.search(r'content-desc="Hunt mode details"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',s)
print((int(m[1])+int(m[3]))//2,(int(m[2])+int(m[4]))//2) if m else print(400,2200)
P
)
adb shell input tap $XY; sleep 3; adb exec-out screencap -p > shots/3-details.png
adb logcat -d -v time HuntMode:V HuntWatch:V AndroidRuntime:E chromium:I '*:S' > shots/log.txt
tail -60 shots/log.txt
! grep -q 'FATAL EXCEPTION' shots/log.txt
