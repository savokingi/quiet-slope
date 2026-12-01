#!/usr/bin/env python3
"""Exercise the signed Snowboard Xtreme APK on a freshly booted Android AVD."""

import argparse
import hashlib
import io
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from statistics import median

from PIL import Image


PACKAGE = "com.savokingi.quietslope"
ACTIVITY = f"{PACKAGE}/.MainActivity"
DEFAULT_RELEASE = (
    "bc8ed0762efe20a49edb79079cf92a26583227cae41892198519fa21579578d6",
    "12.2.0",
    "3",
    "4fc402d7d303660a3d25f67c7511b384d7677e87",
)
DEVICE_ROOT = "/data/local/tmp/snowboard-smoke"
START = ("Ехать", "Повторить спуск")
HELP = "Управление"
PAUSE = "Продолжим спуск?"
RESUME = "Продолжить"
REALISM = ("Реализм", "Реализм · вкл", "Реализм · выкл")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def adb(*args, timeout=20):
    command = ["adb", *args]
    result = subprocess.run(command, capture_output=True, timeout=timeout)
    if result.returncode:
        output = (result.stdout + result.stderr).decode("utf-8", errors="replace")
        raise RuntimeError(f"{' '.join(command)} returned {result.returncode}: {output.strip()}")
    return result.stdout


def shell(*args, timeout=20):
    return adb("shell", *args, timeout=timeout).decode("utf-8", errors="replace").strip()


def wait_for(description, probe, timeout=20):
    deadline = time.monotonic() + timeout
    while True:
        value = probe()
        if isinstance(value, ET.Element) or value:
            return value
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Timed out waiting for {description}")
        time.sleep(0.35)


def bounds(node):
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if match:
        x1, y1, x2, y2 = map(int, match.groups())
        if x1 < x2 and y1 < y2:
            return x1, y1, x2, y2
    return None


def labels(node):
    return tuple(" ".join(node.get(key, "").split()).casefold() for key in ("text", "content-desc"))


def find(tree, *names, button=False):
    expected = {name.casefold() for name in names}
    for node in tree.iter("node"):
        if node.get("package") != PACKAGE or not bounds(node):
            continue
        if button and (
            node.get("enabled") == "false"
            or (
                node.get("clickable") != "true"
                and not node.get("class", "").endswith(("Button", "Switch", "CheckBox"))
            )
        ):
            continue
        if expected.intersection(labels(node)):
            return node
    return None


def flag(node):
    if node is None:
        return None
    for name in labels(node):
        state = re.fullmatch(r"реализм\s*[·:–-]\s*(вкл|выкл)\.?", name)
        if state:
            return state[1] == "вкл"
    if node.get("checkable") == "true" and node.get("checked") in {"true", "false"}:
        return node.get("checked") == "true"
    return None


def tap_at(x, y):
    return f"input touchscreen tap {x} {y}"


def tap_command(node):
    left, top, right, bottom = bounds(node)
    return tap_at((left + right) // 2, (top + bottom) // 2)


def capture_command(name):
    return f"screencap -p {DEVICE_ROOT}/{name}.png"


def active_network():
    output = shell("dumpsys", "connectivity")
    match = re.search(r"^\s*Active default network:\s*(\S+)", output, re.MULTILINE)
    require(match, "dumpsys connectivity did not expose the active default network")
    return match[1]


def webview_bounds(tree):
    view = next((node for node in tree.iter("node")
                 if node.get("package") == PACKAGE
                 and node.get("class") == "android.webkit.WebView" and bounds(node)), None)
    require(view is not None, "No bounded WebView in the hierarchy")
    return bounds(view)


def require_full_display(tree, image):
    actual = webview_bounds(tree)
    expected = (0, 0, image.width, image.height)
    require(image.width > image.height, "App display is not landscape")
    require(tuple(actual) == expected, f"WebView does not fill display: {actual}, expected {expected}")
    return {"display_px": [image.width, image.height], "webview_bounds": list(actual)}


def game_controls(tree):
    # Match styles.css landscape rules; the WebView must fill the display.
    left, top, right, bottom = webview_bounds(tree)
    scale = int(shell("wm", "density").splitlines()[-1].split()[-1]) / 160
    width, height = (right - left) / scale, (bottom - top) / scale
    require(left == top == 0 and width > height and width > 360,
            f"Unexpected landscape WebView: {width:g} x {height:g} at {left},{top}")
    mobile, short = width <= 600, height <= 530
    margin = 18 if mobile else 24
    lean = 67 if short else 66 if mobile else 78
    jump_radius = (75 if short else 80 if mobile else 78) / 2
    jump_width = 82 if mobile else 96
    grind_width, grind_radius = (68, 32) if mobile else (78, 36)
    action_gap = 8 if mobile else 12
    lean_gap = 10 if mobile else 14
    # Caption line-height is normal: 12px Segoe UI => ~14.4px in short landscape.
    caption_and_bottom = 13 + 5 + 14.4 if short else (24 if mobile else 20) + (9 if mobile else 8) + 15.6
    pause_left, pause_top = (17, 10) if mobile else (25, 10 if short else 20)
    pause_width = 40 if short else 38 if mobile else 44
    pause_height = 40 if short or mobile else 44
    return {
        "pause": (round((pause_left + pause_width / 2) * scale),
                  round((pause_top + pause_height / 2) * scale)),
        "ollie": (round(right - (margin + jump_width / 2) * scale),
                  round(bottom - (caption_and_bottom + jump_radius) * scale), jump_radius * scale),
        "grind": (round(right - (margin + jump_width + action_gap + grind_width / 2) * scale),
                  round(bottom - (caption_and_bottom + grind_radius) * scale), grind_radius * scale),
        "left": (round((margin + lean / 2) * scale),
                 round(bottom - (caption_and_bottom + lean / 2 + 20) * scale), lean / 2 * scale),
        "right": (round((margin + lean * 1.5 + lean_gap) * scale),
                  round(bottom - (caption_and_bottom + lean / 2) * scale), lean / 2 * scale),
    }


def button_contrast(image, x, y, radius):
    # Compare the fill with nearby snow in the same frame so camera motion
    # affects the measurement less. Skip the icon and the antialiased edge.
    image = image.convert("L")
    fill, surroundings = [], []
    for dy in range(-round(radius * 1.3), round(radius * 1.3) + 1, 2):
        for dx in range(-round(radius * 1.3), round(radius * 1.3) + 1, 2):
            if not (0 <= x + dx < image.width and 0 <= y + dy < image.height):
                continue
            distance = (dx * dx + dy * dy) / (radius * radius)
            if 0.50 ** 2 <= distance <= 0.73 ** 2:
                fill.append(image.getpixel((x + dx, y + dy)))
            if 1.15 ** 2 <= distance <= 1.29 ** 2:
                surroundings.append(image.getpixel((x + dx, y + dy)))
    return median(fill) - median(surroundings)


class Smoke:
    def __init__(self, args):
        self.apk = args.apk
        self.out = args.out
        self.expected_sha256 = args.sha256
        self.expected_version = args.version
        self.expected_version_code = args.version_code
        self.out.mkdir(parents=True, exist_ok=True)
        self.report = {
            "package": PACKAGE,
            "source_sha": args.source_sha,
            "expected_apk_sha256": self.expected_sha256,
            "expected_version": self.expected_version,
            "expected_version_code": self.expected_version_code,
            "checks": {},
        }
        self.stage = "setup"
        self.rotate_setup = False
        self.report["not_covered"] = ["Real two-pointer pinch injection", "Reverse landscape sensor rotation"]
        self.network_changed = False
        self.logs_started = False

    def passed(self, detail=True):
        self.report["checks"][self.stage] = detail
        print(f"PASS {self.stage}", flush=True)

    def screenshot(self, name):
        data = adb("exec-out", "screencap", "-p")
        (self.out / f"{name}.png").write_bytes(data)
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            return image.copy()

    def ui(self, name, condition):
        output = b""

        def query():
            nonlocal output
            # Remove the old dump to avoid reusing stale UI on a failed dump.
            output = adb("shell", f"rm -f {DEVICE_ROOT}/window.xml; "
                         f"uiautomator dump {DEVICE_ROOT}/window.xml; "
                         f"if test -s {DEVICE_ROOT}/window.xml; then cat {DEVICE_ROOT}/window.xml; fi",
                         timeout=16)
            offset = output.find(b"<?xml")
            if offset < 0:
                return None
            data = output[offset:]
            (self.out / f"{name}.xml").write_bytes(data)
            tree = ET.fromstring(data)
            # A fresh Android profile presents this native tutorial above the
            # first immersive app. Dismiss only its exact system OK button.
            if any(node.get("resource-id") == "android:id/immersive_cling_title"
                   for node in tree.iter("node")):
                ok = next((node for node in tree.iter("node")
                           if node.get("resource-id") == "android:id/ok" and bounds(node)), None)
                require(ok is not None, "Fullscreen tutorial has no bounded OK button")
                self.screenshot("android-fullscreen-tip")
                shell(tap_command(ok))
                return None
            return tree if condition(tree) else None

        try:
            return wait_for(f"game accessibility checkpoint {name}", query, timeout=25)
        except Exception:
            (self.out / f"{name}-uiautomator.txt").write_bytes(output)
            self.screenshot(name)
            raise

    def menu(self, name):
        tree = self.ui(name, lambda tree: find(tree, *START, button=True) is not None
                       and find(tree, HELP, button=True) is not None)
        self.full_display(name, tree)
        return tree

    def paused(self, name):
        tree = self.ui(name, lambda tree: find(tree, PAUSE) is not None
                       and find(tree, RESUME, button=True) is not None)
        self.full_display(name, tree)
        return tree

    def full_display(self, name, tree):
        detail = require_full_display(tree, self.screenshot(name))
        self.report.setdefault("full_display_checkpoints", {})[name] = detail
        return detail

    def realism(self, name, enabled):
        def matches(tree):
            node = find(tree, *REALISM, button=True)
            return node is not None and flag(node) in (enabled, None)

        tree = self.ui(name, matches)
        self.screenshot(name)
        node = find(tree, *REALISM, button=True)
        if flag(node) is None:
            # WebView exposes aria-pressed to accessibility services, but the
            # legacy UI Automator XML omits that state on ToggleButton. Keep
            # the visible label as evidence; do not silently count it as read.
            self.report.setdefault("visual_review_required", {})[name] = {
                "expected_enabled": enabled,
                "screenshot": f"{name}.png",
                "reason": "UI Automator XML omitted the toggle state",
            }
        return node.attrib

    def launch(self, *, fresh=False):
        if fresh:
            shell("am", "force-stop", PACKAGE)
        output = shell("am", "start", "-W", "-n", ACTIVITY,
                       "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
                       timeout=30)
        require("Status: ok" in output, f"Activity launch failed: {output}")

    def drive(self, start, last_action, frames=()):
        # Send these actions together so host round trips and accessibility
        # queries do not let an unattended ride run into the first obstacle.
        commands = [tap_command(start), "sleep 1", *frames, last_action]
        shell("set -e; " + "; ".join(commands), timeout=25)

    def hold(self, name, start, controls):
        x, y, radius = controls[name]
        before, during, after = (f"{name}-{state}" for state in ("idle", "held", "released"))
        self.drive(
            start,
            tap_at(*controls["pause"]),
            [
                capture_command(before),
                f"trap 'input touchscreen motionevent CANCEL {x} {y}' EXIT",
                f"input touchscreen motionevent DOWN {x} {y}",
                "sleep 0.7",
                capture_command(during),
                f"input touchscreen motionevent UP {x} {y}",
                "trap - EXIT",
                "sleep 0.7",
                capture_command(after),
            ],
        )
        images = []
        for frame in (before, during, after):
            path = self.out / f"{frame}.png"
            adb("pull", f"{DEVICE_ROOT}/{frame}.png", str(path))
            with Image.open(path) as image:
                images.append(button_contrast(image, x, y, radius))
        paused = self.paused(f"{name}-pause")
        evidence = {
            "center_px": [x, y],
            "minimum_hold_ms": 700,
            "idle_held_released_luminance_delta": images,
            "press_and_release_visible": min(images[0], images[2]) - images[1] >= 5,
        }
        self.review_hold_evidence(name, evidence)
        return paused, evidence

    def review_hold_evidence(self, name, evidence):
        visible = evidence["press_and_release_visible"]
        evidence["result"] = "passed" if visible else "needs_visual_review"
        if not visible:
            self.report.setdefault("visual_review_required", {})[f"{name}-hold"] = {
                "status": "pending",
                "reason": "Moving scene background makes button contrast inconclusive",
                "frames": [
                    {"screenshot": f"{name}-{state}.png", "expected_pressed": pressed}
                    for state, pressed in (("idle", False), ("held", True), ("released", False))
                ],
            }

    def run(self):
        with self.apk.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        self.report["apk_sha256"] = digest
        require(digest == self.expected_sha256,
                f"Unexpected APK SHA-256: expected {self.expected_sha256}, got {digest}")
        self.report["android_api"] = int(shell("getprop", "ro.build.version.sdk"))
        require(self.report["android_api"] in {31, 35, 36}, "Expected Android API 31, 35 or 36")
        require(shell("getprop", "ro.kernel.qemu") == "1", "Expected an Android emulator")
        shell("mkdir", "-p", DEVICE_ROOT)
        adb("logcat", "-c")
        self.logs_started = True
        (self.out / "device-fingerprint.txt").write_text(shell("getprop", "ro.build.fingerprint") + "\n", encoding="utf-8")
        provider = shell("dumpsys", "webviewupdate")
        (self.out / "webview-provider.txt").write_text(provider + "\n", encoding="utf-8")
        wait_for("unlocked Android user", lambda: "RUNNING_UNLOCKED" in shell("dumpsys", "user"), timeout=180)
        shell("input", "keyevent", "KEYCODE_WAKEUP")
        shell("wm", "dismiss-keyguard")
        self.stage = "platform-preflight"
        settings = shell("am", "start", "-W", "-a", "android.settings.SETTINGS", timeout=60)
        (self.out / "platform-launch.txt").write_text(settings + "\n", encoding="utf-8")
        self.screenshot("platform-settings")
        require("Status: ok" in settings, f"Android cannot launch its own Settings: {settings}")
        version = re.search(r"Current WebView package.*?,\s*(\d+)\.", provider)
        require(version is not None and int(version[1]) >= 93, "This emulator needs WebView 93 or newer for the release's JavaScript")
        self.passed({"settings_launched": True, "webview_major": int(version[1])})
        shell("input", "keyevent", "KEYCODE_HOME")
        self.stage = "setup"
        installed = adb("install", "--no-streaming", "-r", str(self.apk), timeout=300).decode().strip()
        require("Success" in installed, installed)
        info = shell("dumpsys", "package", PACKAGE)
        (self.out / "package.txt").write_text(info + "\n", encoding="utf-8")
        installed_name = re.search(r"^[ \t]*versionName=(\S+)[ \t\r]*$", info, re.MULTILINE)
        installed_code = re.search(r"^[ \t]*versionCode=([0-9]+)(?:[ \t\r]|$)", info, re.MULTILINE)
        self.report["version"] = installed_name[1] if installed_name else None
        self.report["version_code"] = int(installed_code[1]) if installed_code else None
        require(self.report["version"] == self.expected_version
                and self.report["version_code"] == self.expected_version_code,
                f"Wrong installed package version: expected {self.expected_version} "
                f"({self.expected_version_code}), got {self.report['version']} ({self.report['version_code']})")
        require(not re.search(r"\bDEBUGGABLE\b", info), "Installed app is debuggable")
        require(shell("pm", "clear", PACKAGE) == "Success", "Could not reset the test app to a fresh state")
        self.passed()

        self.stage = "online-launch-canvas"
        wait_for("connected emulator", lambda: active_network() not in {"none", "null"}, timeout=120)
        self.rotate_setup = True
        shell("wm", "fixed-to-user-rotation", "disabled")
        shell("wm", "user-rotation", "lock", "0")
        def launcher_is_portrait():
            launcher = self.screenshot("natural-portrait-before-launch")
            return launcher.height > launcher.width
        wait_for("natural portrait launcher before app launch", launcher_is_portrait)
        self.launch()
        menu = self.menu("menu-launch")
        image = self.screenshot("menu-launch")
        require(image.width > image.height, "App did not choose landscape from portrait launcher")
        # This region contains the slope and mountain layers away from the menu.
        region = image.convert("RGB").crop((image.width * 4 // 5, image.height // 3,
                                            image.width * 19 // 20, image.height * 4 // 5))
        color_count = len(region.quantize(colors=32).getcolors())
        require(color_count >= 12, f"Scene context looks blank: {color_count} sampled colors")
        controls = game_controls(menu)
        self.passed({"image_size": [image.width, image.height], "scene_color_bins": color_count})

        self.stage = "help"
        shell(tap_command(find(menu, HELP, button=True)))
        help_tree = self.ui("help-open", lambda tree: find(tree, "Четыре кнопки · весь склон") is not None
                            and find(tree, "Закрыть справку", button=True) is not None)
        self.screenshot("help-open")
        shell(tap_command(find(help_tree, "Закрыть справку", button=True)))
        self.menu("help-closed")
        self.passed()

        self.stage = "menu-realism-default-toggle-and-persistence"
        enabled = self.realism("menu-realism-default-on", True)
        shell(tap_command(ET.Element("node", enabled)))
        disabled = self.realism("menu-realism-off", False)
        self.launch(fresh=True)
        self.menu("menu-relaunched-off")
        persisted = self.realism("menu-realism-persisted-off", False)
        self.passed({"default": enabled, "disabled": disabled, "persisted": persisted})

        self.stage = "start-and-pause-button"
        menu = self.menu("menu-before-ride")
        require(find(menu, "Ехать", button=True) is not None, "Fresh installation did not show Ехать")
        self.drive(find(menu, "Ехать", button=True), tap_at(*controls["pause"]), [capture_command("ride")])
        adb("pull", f"{DEVICE_ROOT}/ride.png", str(self.out / "ride.png"))
        paused = self.paused("pause-button")
        self.passed()

        self.stage = "pause-realism-toggle-and-menu-sync"
        before = self.realism("pause-realism-off", False)
        shell(tap_command(ET.Element("node", before)))
        enabled = self.realism("pause-realism-on", True)
        shell(tap_command(find(paused, "Главное меню", button=True)))
        self.menu("menu-from-pause")
        synced = self.realism("menu-realism-synced-on", True)
        self.launch(fresh=True)
        self.menu("menu-relaunched-on")
        persisted = self.realism("menu-realism-persisted-on", True)
        self.passed({"pause_before": before, "pause_after": enabled, "menu_after": synced,
                     "menu_persisted": persisted})

        self.stage = "touchscreen-holds"
        menu = self.menu("menu-before-controls")
        paused, ollie = self.hold("ollie", find(menu, *START, button=True), controls)
        paused, left = self.hold("left", find(paused, "Сначала", button=True), controls)
        paused, right = self.hold("right", find(paused, "Сначала", button=True), controls)
        paused, grind = self.hold("grind", find(paused, "Сначала", button=True), controls)
        input_evidence = {"ollie": ollie, "left": left, "right": right, "grind": grind}
        self.report["checks"][self.stage] = input_evidence
        if all(evidence["press_and_release_visible"] for evidence in input_evidence.values()):
            self.passed(input_evidence)

        self.stage = "ollie-tap-and-android-back"
        x, y, _ = controls["ollie"]
        self.drive(find(paused, "Сначала", button=True), "input keyevent KEYCODE_BACK",
                   [tap_at(x, y), "sleep 0.20", capture_command("ollie-tap")])
        adb("pull", f"{DEVICE_ROOT}/ollie-tap.png", str(self.out / "ollie-tap.png"))
        paused = self.paused("pause-after-android-back")
        self.passed({"tap_sent_at_px": [x, y], "back_pause_observed": True})

        self.stage = "home-and-return-paused"
        pid = shell("pidof", PACKAGE)
        self.drive(find(paused, RESUME, button=True), "input keyevent KEYCODE_HOME")
        wait_for("launcher after Home", lambda: any(
            "topResumedActivity=" in line and "launcher" in line.casefold()
            for line in shell("dumpsys", "activity", "activities").splitlines()
        ))
        self.screenshot("home")
        self.launch()
        self.paused("paused-after-home")
        require(shell("pidof", PACKAGE) == pid, "Home and return changed application process")
        self.passed()

        self.stage = "landscape-after-cold-relaunch"
        self.launch(fresh=True)
        menu = self.menu("menu-landscape-relaunched")
        self.drive(find(menu, *START, button=True), "input keyevent KEYCODE_BACK")
        self.paused("paused-landscape-relaunched")
        self.passed()

        self.stage = "offline-cold-launch-and-network-restore"
        self.network_changed = True
        shell("svc", "wifi", "disable")
        shell("svc", "data", "disable")
        wait_for("loss of default network", lambda: active_network() in {"none", "null"})
        self.launch(fresh=True)
        menu = self.menu("menu-offline")
        self.screenshot("menu-offline")
        self.drive(find(menu, *START, button=True), "input keyevent KEYCODE_BACK")
        paused = self.paused("pause-offline")
        require(active_network() in {"none", "null"}, "Network came back during the offline run")
        self.restore_network()
        network = wait_for("restored default network",
                           lambda: net if (net := active_network()) not in {"none", "null"} else None)
        self.paused("pause-after-network-restore")
        shell(tap_command(find(paused, "Главное меню", button=True)))
        self.menu("menu-after-network-restore")
        self.screenshot("menu-after-network-restore")
        self.passed({"offline_default_network": None, "restored_default_network": network})

        self.stage = "touchscreen-evidence"
        unseen = [name for name, result in input_evidence.items() if not result["press_and_release_visible"]]
        self.report["checks"][self.stage] = {
            "result": "needs_visual_review" if unseen else "passed",
            "pending": unseen,
        }

    def restore_network(self):
        shell("svc", "wifi", "enable")
        shell("svc", "data", "enable")
        self.network_changed = False

    def finish(self):
        cleanup_errors = []
        cleanup = []
        if self.logs_started:
            cleanup.append(lambda: (self.out / "logcat.txt").write_bytes(
                adb("logcat", "-d", "-v", "threadtime", "-t", "5000", timeout=30)
            ))
        if self.network_changed:
            cleanup.append(self.restore_network)
        if self.rotate_setup:
            cleanup.append(lambda: shell("wm", "fixed-to-user-rotation", "default"))
            cleanup.append(lambda: shell("wm", "user-rotation", "free"))
        for action in cleanup:
            try:
                action()
            except Exception as error:
                cleanup_errors.append(str(error))
        if cleanup_errors:
            self.report["artifact_or_cleanup_errors"] = cleanup_errors
            self.report["result"] = "failed"
        (self.out / "report.json").write_text(
            json.dumps(self.report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("qa-results"))
    release = parser.add_argument_group(
        "release metadata", "Supply all four values together. The default refers to release 12.2.0 (version code 3)."
    )
    release.add_argument("--sha256", metavar="HEX", help="expected APK SHA-256 from the release metadata")
    release.add_argument("--version", metavar="X.Y.Z", help="expected Android versionName")
    release.add_argument("--version-code", metavar="N", help="expected positive Android versionCode")
    release.add_argument("--source-sha", metavar="HEX", help="Git commit SHA of the source used to build the APK")
    args = parser.parse_args()
    metadata = args.sha256, args.version, args.version_code, args.source_sha
    if all(value is None for value in metadata):
        args.sha256, args.version, args.version_code, args.source_sha = DEFAULT_RELEASE
    elif any(value is None for value in metadata):
        parser.error("--sha256, --version, --version-code and --source-sha must be provided together")

    if not re.fullmatch(r"[0-9a-fA-F]{64}", args.sha256):
        parser.error("--sha256 must be a 64-digit hexadecimal SHA-256")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", args.version):
        parser.error("--version must have the form X.Y.Z with numeric components")
    if not re.fullmatch(r"[1-9][0-9]*", args.version_code):
        parser.error("--version-code must be a positive decimal integer")
    if not re.fullmatch(r"[0-9a-fA-F]{40}", args.source_sha):
        parser.error("--source-sha must be a 40-digit hexadecimal Git commit SHA")
    args.sha256 = args.sha256.lower()
    args.version_code = int(args.version_code)
    args.source_sha = args.source_sha.lower()

    smoke = Smoke(args)
    try:
        smoke.run()
        smoke.report["result"] = "needs_visual_review" if smoke.report.get("visual_review_required") else "passed"
    except Exception as error:
        smoke.report.update(result="failed", failed_stage=smoke.stage, error=str(error))
        print(f"FAIL {smoke.stage}: {error}", file=sys.stderr, flush=True)
        if smoke.logs_started:
            try:
                smoke.screenshot("failure")
            except Exception as screenshot_error:
                smoke.report["failure_screenshot_error"] = str(screenshot_error)
    finally:
        smoke.finish()
    return 0 if smoke.report["result"] == "passed" else 2 if smoke.report["result"] == "needs_visual_review" else 1


if __name__ == "__main__":
    sys.exit(main())
