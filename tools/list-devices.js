#!/usr/bin/env node

/**
 * List available iOS simulators and Android emulators
 * Usage: node tools/list-devices.js [--ios] [--android] [--json]
 */

import { execSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir, platform } from 'os';

const args = process.argv.slice(2);
const showIOS = args.includes('--ios') || (!args.includes('--android'));
const showAndroid = args.includes('--android') || (!args.includes('--ios'));
const outputJSON = args.includes('--json');

// Recommended devices for App Store screenshots
const IOS_SCREENSHOT_DEVICES = {
  'iPhone 16 Pro Max': '6.9"',
  'iPhone 16 Plus': '6.7"',
  'iPhone 15 Pro Max': '6.7"',
  'iPhone 15 Plus': '6.7"',
  'iPhone 14 Plus': '6.7"',
  'iPhone 8 Plus': '5.5"',
  'iPad Pro (12.9-inch)': '12.9"',
};

function getIOSSimulators() {
  if (platform() !== 'darwin') {
    return { error: 'iOS simulators only available on macOS' };
  }

  try {
    const output = execSync('xcrun simctl list devices available --json', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const data = JSON.parse(output);
    const simulators = [];

    for (const [runtime, devices] of Object.entries(data.devices)) {
      // Extract iOS version from runtime string
      const match = runtime.match(/iOS[- ](\d+[.-]\d+)/i);
      if (!match) continue;

      const iosVersion = match[1].replace('-', '.');

      for (const device of devices) {
        const isScreenshotReady = Object.keys(IOS_SCREENSHOT_DEVICES).some(
          (name) => device.name.includes(name.replace(/ \(.*\)/, ''))
        );

        const screenshotSize = Object.entries(IOS_SCREENSHOT_DEVICES).find(
          ([name]) => device.name.includes(name.replace(/ \(.*\)/, ''))
        )?.[1];

        simulators.push({
          name: device.name,
          udid: device.udid,
          state: device.state,
          iosVersion,
          isScreenshotReady,
          screenshotSize: screenshotSize || null,
        });
      }
    }

    return { simulators };
  } catch (error) {
    if (error.message.includes('xcrun')) {
      return { error: 'Xcode Command Line Tools not installed. Run: xcode-select --install' };
    }
    return { error: error.message };
  }
}

function getAndroidEmulators() {
  const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const possiblePaths = [
    androidHome ? join(androidHome, 'emulator', 'emulator') : null,
    join(homedir(), 'Library', 'Android', 'sdk', 'emulator', 'emulator'),
    join(homedir(), 'Android', 'Sdk', 'emulator', 'emulator'),
    '/usr/local/share/android-sdk/emulator/emulator',
  ].filter(Boolean);

  let emulatorPath = null;
  for (const p of possiblePaths) {
    if (existsSync(p)) {
      emulatorPath = p;
      break;
    }
  }

  if (!emulatorPath) {
    // Try bare 'emulator' command
    try {
      execSync('which emulator', { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
      emulatorPath = 'emulator';
    } catch {
      return { error: 'Android SDK not found. Set ANDROID_HOME or install Android Studio.' };
    }
  }

  try {
    const output = execSync(`"${emulatorPath}" -list-avds`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const emulators = output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((name) => ({
        name,
        isTablet: name.toLowerCase().includes('tablet') || name.toLowerCase().includes('ipad'),
      }));

    return { emulators };
  } catch (error) {
    return { error: error.message };
  }
}

function checkFastlane() {
  try {
    const version = execSync('fastlane --version', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const match = version.match(/fastlane (\d+\.\d+\.\d+)/);
    return { installed: true, version: match ? match[1] : 'unknown' };
  } catch {
    return { installed: false, installCmd: 'brew install fastlane' };
  }
}

function formatTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] || '').length))
  );

  const line = (cells) =>
    '| ' + cells.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |';
  const separator = '|' + widths.map((w) => '-'.repeat(w + 2)).join('|') + '|';

  return [line(headers), separator, ...rows.map(line)].join('\n');
}

// Main
const results = {};

if (showIOS) {
  results.ios = getIOSSimulators();
}

if (showAndroid) {
  results.android = getAndroidEmulators();
}

results.fastlane = checkFastlane();

if (outputJSON) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log('# Device & Screenshot Readiness Report\n');

  if (showIOS) {
    console.log('## iOS Simulators\n');
    if (results.ios.error) {
      console.log(`⚠️  ${results.ios.error}\n`);
    } else if (results.ios.simulators.length === 0) {
      console.log('No simulators found. Open Xcode → Settings → Platforms to download.\n');
    } else {
      const rows = results.ios.simulators.map((s) => [
        s.name,
        s.iosVersion,
        s.state,
        s.isScreenshotReady ? `✓ ${s.screenshotSize}` : '',
      ]);
      console.log(formatTable(['Device', 'iOS', 'State', 'Screenshot'], rows));
      console.log('');
    }
  }

  if (showAndroid) {
    console.log('## Android Emulators\n');
    if (results.android.error) {
      console.log(`⚠️  ${results.android.error}\n`);
    } else if (results.android.emulators.length === 0) {
      console.log('No emulators found. Create one in Android Studio → Device Manager.\n');
    } else {
      const rows = results.android.emulators.map((e) => [
        e.name,
        e.isTablet ? 'Tablet' : 'Phone',
      ]);
      console.log(formatTable(['AVD Name', 'Type'], rows));
      console.log('');
    }
  }

  console.log('## Fastlane\n');
  if (results.fastlane.installed) {
    console.log(`✓ Installed (v${results.fastlane.version})\n`);
  } else {
    console.log(`✗ Not installed\n  Install: ${results.fastlane.installCmd}\n`);
  }
}
