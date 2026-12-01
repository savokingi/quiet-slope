#!/usr/bin/env python3
"""Verify first installation and first launch offline on an empty Android AVD."""

import argparse
import hashlib
import importlib.util
from pathlib import Path
import re
import sys
import zipfile

spec = importlib.util.spec_from_file_location('android_smoke', Path(__file__).with_name('android-emulator-smoke.py'))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)


class OfflineFirst(h.Smoke):
    def run(self):
        self.report['not_covered'] = ['Live ad display']
        self.report['ads_live_show_not_tested'] = True
        self.stage = 'offline-first-preflight'
        with self.apk.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        self.report['apk_sha256'] = digest
        h.require(digest == self.expected_sha256, 'Unexpected APK SHA-256')
        with zipfile.ZipFile(self.apk) as archive:
            asset = archive.getinfo('assets/index.html')
            h.require(0 < asset.file_size <= 16 * 1024 * 1024, 'Invalid local HTML asset size')
            html = archive.read(asset).decode('utf-8')
            h.require('<canvas' in html and 'id="game"' in html, 'Missing bundled game HTML')
            self.report['local_html_asset'] = {'path': asset.filename, 'bytes': asset.file_size}
        h.require(h.shell('getprop', 'ro.kernel.qemu') == '1', 'Expected emulator')
        api = int(h.shell('getprop', 'ro.build.version.sdk'))
        h.require(api in {31, 35, 36}, 'Expected Android API 31, 35 or 36')
        self.report['android_api'] = api
        packages = h.shell('pm', 'list', 'packages', h.PACKAGE).splitlines()
        h.require(f'package:{h.PACKAGE}' not in [line.strip() for line in packages],
                  'App already exists: use a new empty AVD; this script never clears or uninstalls it')
        h.shell('mkdir', '-p', h.DEVICE_ROOT)
        self.logs_started = True
        self.network_changed = True
        h.shell('svc', 'wifi', 'disable')
        h.shell('svc', 'data', 'disable')
        h.wait_for('offline before first install', lambda: h.active_network() in {'none', 'null'})
        self.report['network_before_install'] = h.active_network()
        h.require(self.report['network_before_install'] in {'none', 'null'}, 'Network became active')
        self.passed()

        self.stage = 'fresh-install-offline'
        installed = h.adb('install', '--no-streaming', str(self.apk), timeout=300).decode().strip()
        h.require('Success' in installed, 'Fresh install failed')
        info = h.shell('dumpsys', 'package', h.PACKAGE)
        (self.out / 'package.txt').write_text(info, encoding='utf-8')
        name = re.search(r'^[ \t]*versionName=(\S+)[ \t\r]*$', info, re.MULTILINE)
        code = re.search(r'^[ \t]*versionCode=([0-9]+)(?:[ \t\r]|$)', info, re.MULTILINE)
        h.require(name and name[1] == self.expected_version and code
                  and int(code[1]) == self.expected_version_code, 'Wrong installed release version')
        h.require(not re.search(r'\bDEBUGGABLE\b', info), 'Installed app is debuggable')
        self.report.update(version=name[1], version_code=int(code[1]))
        self.passed()

        self.stage = 'first-launch-offline'
        h.require(h.active_network() in {'none', 'null'}, 'Network active before first launch')
        self.launch()
        menu = self.menu('first-offline-menu')
        self.passed({'first_launch_offline': True})
        self.stage = 'offline-first-ride-and-back'
        self.drive(h.find(menu, *h.START, button=True), 'input keyevent KEYCODE_BACK',
                   [h.capture_command('first-offline-ride')])
        h.adb('pull', f'{h.DEVICE_ROOT}/first-offline-ride.png', str(self.out / 'first-offline-ride.png'))
        self.paused('first-offline-back-pause')
        self.passed()
        self.stage = 'offline-force-stop-relaunch'
        self.launch(fresh=True)
        self.menu('first-offline-relaunched-menu')
        network = h.active_network()
        h.require(network in {'none', 'null'}, 'Network active during offline first-launch flow')
        self.report['network_after_relaunch'] = network
        self.passed()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apk', type=Path, required=True)
    parser.add_argument('--out', type=Path, default=Path('qa-offline-first-results'))
    for flag in ('sha256', 'version', 'version-code', 'source-sha'):
        parser.add_argument('--' + flag, required=True)
    args = parser.parse_args()
    for value, pattern, label in ((args.sha256, r'[0-9a-fA-F]{64}', 'sha256'),
                                  (args.source_sha, r'[0-9a-fA-F]{40}', 'source-sha'),
                                  (args.version, r'[0-9]+\.[0-9]+\.[0-9]+', 'version'),
                                  (args.version_code, r'[1-9][0-9]*', 'version-code')):
        if not re.fullmatch(pattern, value):
            parser.error('Invalid --' + label)
    args.sha256, args.source_sha = args.sha256.lower(), args.source_sha.lower()
    args.version_code = int(args.version_code)
    smoke = OfflineFirst(args)
    try:
        smoke.run()
        smoke.report['result'] = 'passed'
    except Exception as error:
        smoke.report.update(result='failed', failed_stage=smoke.stage, error=str(error))
        if smoke.logs_started:
            try:
                smoke.screenshot('failure')
            except Exception as capture_error:
                smoke.report['failure_screenshot_error'] = str(capture_error)
    finally:
        # Inherited cleanup only saves logcat/report and restores virtual networks;
        # rotate_setup stays false, and no app/profile data is ever removed.
        smoke.finish()
    print(smoke.report['result'])
    return 0 if smoke.report['result'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
