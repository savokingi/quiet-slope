#!/usr/bin/env python3
"""Check real two-pointer emulator gestures without app debugging or JS injection."""

import argparse
import importlib.util
import os
from pathlib import Path
import re
import sys
import time
import xml.etree.ElementTree as ET
import json


ROOT = Path(__file__).resolve().parents[1]


def transform(x, y, width, height, rotation):
    # Display is landscape; emulator Touch coordinates use natural portrait.
    if rotation == 1:
        return height - 1 - y, x
    return y, width - 1 - x


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=Path('qa-gesture-results'))
    parser.add_argument('--rotation', type=int, choices=(1, 3), default=1,
                        help='actual display rotation from dumpsys input; 1=90, 3=270')
    parser.add_argument('--grpc-deps', type=Path, default=ROOT / '.deploy/tools/emulator-grpc-python')
    parser.add_argument('--grpc-stubs', type=Path, default=ROOT / '.deploy/tools/emulator-grpc-stubs')
    parser.add_argument('--discovery-dir', type=Path,
                        default=Path(os.environ.get('TEMP', '.')) / 'avd/running')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    report = {'result': 'failed', 'rotation': args.rotation, 'gestures': {},
              'not_covered': ['Gameplay physics'], 'visual_review_required': []}
    channel = None
    try:
        # Help works without loading SDK dependencies or reading credentials.
        sys.path[:0] = [str(args.grpc_deps), str(args.grpc_stubs)]
        import grpc
        import emulator_controller_pb2 as pb
        import emulator_controller_pb2_grpc as rpc
        spec = importlib.util.spec_from_file_location('android_smoke', ROOT / 'qa/android-emulator-smoke.py')
        harness = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(harness)
        harness.require(os.environ.get('ANDROID_SERIAL') == 'emulator-5556',
                        'Set ANDROID_SERIAL=emulator-5556 before running')
        harness.require(harness.shell('getprop', 'ro.kernel.qemu') == '1', 'Expected emulator')
        # Credentials stay in memory and never enter report/error output.
        candidates = []
        for path in args.discovery_dir.glob('pid_*.ini'):
            data = path.read_text(encoding='utf-8')
            port = re.search(r'^grpc\.port\s*=\s*(\d+)\s*$', data, re.MULTILINE)
            token = re.search(r'^grpc\.token\s*=\s*(\S+)\s*$', data, re.MULTILINE)
            if port and port[1] == '8554' and token:
                candidates.append(token[1])
        harness.require(len(candidates) == 1, 'Expected one authenticated discovery entry for port 8554')
        channel = grpc.insecure_channel('127.0.0.1:8554')
        stub = rpc.EmulatorControllerStub(channel)
        metadata = (('authorization', 'Bearer ' + candidates[0]),)
        del candidates
        harness.shell('mkdir', '-p', harness.DEVICE_ROOT)

        def capture(name):
            data = harness.adb('exec-out', 'screencap', '-p')
            (args.out / (name + '.png')).write_bytes(data)
            import io
            from PIL import Image
            with Image.open(io.BytesIO(data)) as image:
                return image.copy()

        def menu(name):
            def query():
                data = harness.adb('shell', f'rm -f {harness.DEVICE_ROOT}/gesture.xml; '
                                   f'uiautomator dump {harness.DEVICE_ROOT}/gesture.xml; '
                                   f'cat {harness.DEVICE_ROOT}/gesture.xml', timeout=20)
                offset = data.find(b'<?xml')
                if offset < 0:
                    return None
                tree = ET.fromstring(data[offset:])
                if any(n.get('resource-id') == 'android:id/immersive_cling_title' for n in tree.iter('node')):
                    ok = next((n for n in tree.iter('node') if n.get('resource-id') == 'android:id/ok'
                               and harness.bounds(n)), None)
                    harness.require(ok is not None, 'Fullscreen tutorial has no exact system OK')
                    harness.shell(harness.tap_command(ok))
                    return None
                button = harness.find(tree, *harness.START, button=True)
                if button is None:
                    return None
                (args.out / (name + '.xml')).write_bytes(data[offset:])
                return tree
            tree = harness.wait_for('menu accessibility', query, timeout=30)
            image = capture(name)
            harness.require_full_display(tree, image)
            return tree, image

        tree, image = menu('before')
        width, height = image.size
        report['display_px'] = [width, height]
        baseline = list(harness.bounds(harness.find(tree, *harness.START, button=True)))
        report['baseline_start_bounds'] = baseline
        clickable = [harness.bounds(n) for n in tree.iter('node')
                     if n.get('clickable') == 'true' and harness.bounds(n)]
        # Keep the complete pinch path away from any actionable menu element.
        center = None
        for yf in (0.8, 0.65, 0.5, 0.35):
            for xf in (0.8, 0.65, 0.5, 0.35):
                cx, cy = round(width * xf), round(height * yf)
                rect = (cx - 140, cy - 35, cx + 140, cy + 35)
                if rect[0] < 0 or rect[2] >= width or rect[1] < 0 or rect[3] >= height:
                    continue
                if all(rect[2] < l or rect[0] > r or rect[3] < t or rect[1] > b
                       for l, t, r, b in clickable):
                    center = (cx, cy)
                    break
            if center:
                break
        harness.require(center is not None, 'No safe canvas region for two-pointer gesture')
        report['pinch_center_px'] = list(center)

        def send(points, pressure):
            touches = []
            for identifier, (x, y) in enumerate(points):
                nx, ny = transform(x, y, width, height, args.rotation)
                touches.append(pb.Touch(x=nx, y=ny, identifier=identifier, pressure=pressure))
            stub.sendTouch(pb.TouchEvent(touches=touches), metadata=metadata, timeout=10)

        def pinch(name, start, end):
            points = [(center[0] - start, center[1]), (center[0] + start, center[1])]
            sent = 0
            try:
                send(points, 1000)
                sent += 1
                for step in range(1, 17):
                    radius = start + (end - start) * step / 16
                    points = [(round(center[0] - radius), center[1]),
                              (round(center[0] + radius), center[1])]
                    send(points, 1000)
                    sent += 1
                    time.sleep(0.04)
                capture(name + '-two-pointers')
            finally:
                send(points, 0)
            report['gestures'][name] = {'identifiers': [0, 1], 'frames_sent': sent}
            time.sleep(0.4)
            after, _ = menu(name + '-after')
            actual = list(harness.bounds(harness.find(after, *harness.START, button=True)))
            report['gestures'][name]['start_bounds_after'] = actual
            harness.require(actual == baseline, 'Menu start bounds changed after gesture')

        pinch('pinch-out', 30, 130)
        pinch('pinch-in', 130, 30)
        for _ in range(2):
            try:
                send([center], 1000)
                time.sleep(0.04)
            finally:
                send([center], 0)
            time.sleep(0.07)
        time.sleep(0.4)
        tree, _ = menu('doubletap-after')
        actual = list(harness.bounds(harness.find(tree, *harness.START, button=True)))
        report['gestures']['doubletap'] = {'start_bounds_after': actual}
        harness.require(actual == baseline, 'Menu start bounds changed after double tap')
        controls = harness.game_controls(tree)
        harness.shell(harness.tap_command(harness.find(tree, *harness.START, button=True)))
        time.sleep(0.7)
        points = [controls['left'][:2], controls['ollie'][:2]]
        capture('left-ollie-idle')
        try:
            send(points, 1000)
            time.sleep(0.7)
            capture('left-ollie-both-held')
        finally:
            send(points, 0)
        time.sleep(1.1)
        capture('left-ollie-released')
        harness.shell('input', 'keyevent', 'KEYCODE_BACK')
        report['gestures']['left-ollie'] = {'identifiers': [0, 1], 'display_points': points}
        report['visual_review_required'] = ['left-ollie-both-held.png: both buttons visibly pressed',
                                            'left-ollie-released.png: both buttons released']
        report['result'] = 'needs_visual_review'
    except Exception as error:
        # gRPC diagnostics may include request metadata; never serialize them.
        report['error_type'] = type(error).__name__
    finally:
        if channel is not None:
            channel.close()
        (args.out / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(report['result'])
    return 2 if report['result'] == 'needs_visual_review' else 1


if __name__ == '__main__':
    raise SystemExit(main())
