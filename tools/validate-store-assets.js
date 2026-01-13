#!/usr/bin/env node

/**
 * Validate App Store and Play Store assets (screenshots, icons, graphics)
 * Usage: node tools/validate-store-assets.js [--ios] [--android] [--json]
 *
 * Requires: npm install (for image-size package)
 */

import { existsSync, readdirSync, statSync } from 'fs';
import { join, extname, basename } from 'path';
import imageSize from 'image-size';

const args = process.argv.slice(2);
const checkIOS = args.includes('--ios') || (!args.includes('--android'));
const checkAndroid = args.includes('--android') || (!args.includes('--ios'));
const outputJSON = args.includes('--json');

// App Store Connect requirements
const IOS_REQUIREMENTS = {
  icon: { width: 1024, height: 1024, name: 'App Icon' },
  screenshots: {
    '6.9"': { width: 1320, height: 2868, alt: [1290, 2796] }, // iPhone 16 Pro Max
    '6.7"': { width: 1290, height: 2796, alt: [1284, 2778] }, // iPhone 15 Plus / 14 Plus
    '6.5"': { width: 1284, height: 2778, alt: [1242, 2688] }, // iPhone 14 / older
    '5.5"': { width: 1242, height: 2208 }, // iPhone 8 Plus
    '12.9" iPad': { width: 2048, height: 2732 }, // iPad Pro
  },
};

// Play Store requirements
const ANDROID_REQUIREMENTS = {
  icon: { width: 512, height: 512, name: 'App Icon' },
  featureGraphic: { width: 1024, height: 500, name: 'Feature Graphic' },
  screenshots: {
    phone: { minWidth: 320, minHeight: 320, maxWidth: 3840, maxHeight: 3840 },
    tablet7: { minWidth: 320, minHeight: 320 },
    tablet10: { minWidth: 320, minHeight: 320 },
  },
};

// Common asset locations
const ASSET_PATHS = {
  ios: {
    icon: ['assets/icon.png', 'src/assets/icon.png', 'app/assets/icon.png'],
    screenshots: [
      'ios/fastlane/screenshots',
      'fastlane/screenshots',
      'screenshots/ios',
      'assets/screenshots/ios',
    ],
  },
  android: {
    icon: ['assets/icon.png', 'assets/adaptive-icon.png', 'src/assets/icon.png'],
    featureGraphic: [
      'assets/feature-graphic.png',
      'android/fastlane/metadata/android/en-US/images/featureGraphic.png',
    ],
    screenshots: [
      'android/fastlane/screenshots',
      'fastlane/screenshots',
      'screenshots/android',
      'assets/screenshots/android',
    ],
  },
};

function findFile(paths) {
  for (const p of paths) {
    if (existsSync(p)) return p;
  }
  return null;
}

function findDir(paths) {
  for (const p of paths) {
    if (existsSync(p) && statSync(p).isDirectory()) return p;
  }
  return null;
}

function getImageDimensions(filePath) {
  try {
    const dimensions = imageSize(filePath);
    return { width: dimensions.width, height: dimensions.height };
  } catch (error) {
    return { error: error.message };
  }
}

function findImages(dir, extensions = ['.png', '.jpg', '.jpeg']) {
  if (!existsSync(dir)) return [];

  const images = [];
  const items = readdirSync(dir);

  for (const item of items) {
    const fullPath = join(dir, item);
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        images.push(...findImages(fullPath, extensions));
      } else if (extensions.includes(extname(fullPath).toLowerCase())) {
        images.push(fullPath);
      }
    } catch {
      // Skip inaccessible
    }
  }
  return images;
}

function matchesSize(actual, required, tolerance = 0) {
  if (required.alt) {
    return (
      (actual.width === required.width && actual.height === required.height) ||
      (actual.width === required.alt[0] && actual.height === required.alt[1])
    );
  }
  return (
    Math.abs(actual.width - required.width) <= tolerance &&
    Math.abs(actual.height - required.height) <= tolerance
  );
}

function detectScreenshotSize(width, height) {
  for (const [size, req] of Object.entries(IOS_REQUIREMENTS.screenshots)) {
    if (matchesSize({ width, height }, req)) {
      return size;
    }
    // Check landscape
    if (matchesSize({ width: height, height: width }, req)) {
      return `${size} (landscape)`;
    }
  }
  return null;
}

function validateIOS() {
  const results = {
    icon: { status: 'missing', path: null, dimensions: null, issues: [] },
    screenshots: { found: [], missing: [], bySize: {} },
  };

  // Check icon
  const iconPath = findFile(ASSET_PATHS.ios.icon);
  if (iconPath) {
    results.icon.path = iconPath;
    const dims = getImageDimensions(iconPath);
    if (dims.error) {
      results.icon.status = 'error';
      results.icon.issues.push(dims.error);
    } else {
      results.icon.dimensions = dims;
      if (dims.width === 1024 && dims.height === 1024) {
        results.icon.status = 'valid';
      } else {
        results.icon.status = 'invalid';
        results.icon.issues.push(`Expected 1024x1024, got ${dims.width}x${dims.height}`);
      }
    }
  }

  // Check screenshots
  const screenshotDir = findDir(ASSET_PATHS.ios.screenshots);
  if (screenshotDir) {
    const images = findImages(screenshotDir);
    for (const img of images) {
      const dims = getImageDimensions(img);
      if (!dims.error) {
        const size = detectScreenshotSize(dims.width, dims.height);
        const info = {
          path: img,
          filename: basename(img),
          width: dims.width,
          height: dims.height,
          detectedSize: size,
        };
        results.screenshots.found.push(info);

        if (size) {
          if (!results.screenshots.bySize[size]) {
            results.screenshots.bySize[size] = [];
          }
          results.screenshots.bySize[size].push(info);
        }
      }
    }
  }

  // Check for missing required sizes
  const requiredSizes = ['6.7"', '5.5"']; // Minimum required
  for (const size of requiredSizes) {
    if (!results.screenshots.bySize[size] || results.screenshots.bySize[size].length === 0) {
      results.screenshots.missing.push(size);
    }
  }

  return results;
}

function validateAndroid() {
  const results = {
    icon: { status: 'missing', path: null, dimensions: null, issues: [] },
    featureGraphic: { status: 'missing', path: null, dimensions: null, issues: [] },
    screenshots: { found: [], issues: [] },
  };

  // Check icon
  const iconPath = findFile(ASSET_PATHS.android.icon);
  if (iconPath) {
    results.icon.path = iconPath;
    const dims = getImageDimensions(iconPath);
    if (dims.error) {
      results.icon.status = 'error';
      results.icon.issues.push(dims.error);
    } else {
      results.icon.dimensions = dims;
      if (dims.width >= 512 && dims.height >= 512) {
        results.icon.status = 'valid';
      } else {
        results.icon.status = 'invalid';
        results.icon.issues.push(`Expected at least 512x512, got ${dims.width}x${dims.height}`);
      }
    }
  }

  // Check feature graphic
  const fgPath = findFile(ASSET_PATHS.android.featureGraphic);
  if (fgPath) {
    results.featureGraphic.path = fgPath;
    const dims = getImageDimensions(fgPath);
    if (dims.error) {
      results.featureGraphic.status = 'error';
      results.featureGraphic.issues.push(dims.error);
    } else {
      results.featureGraphic.dimensions = dims;
      if (dims.width === 1024 && dims.height === 500) {
        results.featureGraphic.status = 'valid';
      } else {
        results.featureGraphic.status = 'invalid';
        results.featureGraphic.issues.push(`Expected 1024x500, got ${dims.width}x${dims.height}`);
      }
    }
  }

  // Check screenshots
  const screenshotDir = findDir(ASSET_PATHS.android.screenshots);
  if (screenshotDir) {
    const images = findImages(screenshotDir);
    for (const img of images) {
      const dims = getImageDimensions(img);
      if (!dims.error) {
        const info = {
          path: img,
          filename: basename(img),
          width: dims.width,
          height: dims.height,
        };

        // Validate dimensions
        const { minWidth, maxWidth, minHeight, maxHeight } = ANDROID_REQUIREMENTS.screenshots.phone;
        if (dims.width < minWidth || dims.height < minHeight) {
          info.issue = `Too small (min ${minWidth}x${minHeight})`;
        } else if (dims.width > maxWidth || dims.height > maxHeight) {
          info.issue = `Too large (max ${maxWidth}x${maxHeight})`;
        }

        results.screenshots.found.push(info);
      }
    }
  }

  if (results.screenshots.found.length < 2) {
    results.screenshots.issues.push('Minimum 2 screenshots required');
  }

  return results;
}

function formatTable(headers, rows) {
  if (rows.length === 0) return 'None found.';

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

if (checkIOS) {
  results.ios = validateIOS();
}

if (checkAndroid) {
  results.android = validateAndroid();
}

if (outputJSON) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log('# Store Asset Validation Report\n');

  if (checkIOS) {
    console.log('## iOS (App Store Connect)\n');

    console.log('### App Icon\n');
    const icon = results.ios.icon;
    if (icon.status === 'missing') {
      console.log('✗ Not found. Expected at: assets/icon.png (1024x1024)\n');
    } else if (icon.status === 'valid') {
      console.log(`✓ Valid: ${icon.path} (${icon.dimensions.width}x${icon.dimensions.height})\n`);
    } else {
      console.log(`✗ Invalid: ${icon.path}`);
      icon.issues.forEach((i) => console.log(`  - ${i}`));
      console.log('');
    }

    console.log('### Screenshots\n');
    if (results.ios.screenshots.found.length === 0) {
      console.log('✗ No screenshots found.\n');
      console.log('Expected locations:');
      ASSET_PATHS.ios.screenshots.forEach((p) => console.log(`  - ${p}`));
      console.log('');
    } else {
      console.log(`Found ${results.ios.screenshots.found.length} screenshots:\n`);

      const rows = results.ios.screenshots.found.map((s) => [
        s.filename,
        `${s.width}x${s.height}`,
        s.detectedSize || '?',
      ]);
      console.log(formatTable(['File', 'Dimensions', 'Device Size'], rows));
      console.log('');

      if (results.ios.screenshots.missing.length > 0) {
        console.log('⚠️  Missing required sizes:');
        results.ios.screenshots.missing.forEach((s) => console.log(`  - ${s}`));
        console.log('');
      }
    }
  }

  if (checkAndroid) {
    console.log('## Android (Play Store)\n');

    console.log('### App Icon\n');
    const icon = results.android.icon;
    if (icon.status === 'missing') {
      console.log('✗ Not found. Expected at: assets/icon.png (512x512 min)\n');
    } else if (icon.status === 'valid') {
      console.log(`✓ Valid: ${icon.path} (${icon.dimensions.width}x${icon.dimensions.height})\n`);
    } else {
      console.log(`✗ Invalid: ${icon.path}`);
      icon.issues.forEach((i) => console.log(`  - ${i}`));
      console.log('');
    }

    console.log('### Feature Graphic\n');
    const fg = results.android.featureGraphic;
    if (fg.status === 'missing') {
      console.log('✗ Not found. Required: 1024x500 PNG\n');
    } else if (fg.status === 'valid') {
      console.log(`✓ Valid: ${fg.path}\n`);
    } else {
      console.log(`✗ Invalid: ${fg.path}`);
      fg.issues.forEach((i) => console.log(`  - ${i}`));
      console.log('');
    }

    console.log('### Screenshots\n');
    if (results.android.screenshots.found.length === 0) {
      console.log('✗ No screenshots found (minimum 2 required).\n');
    } else {
      console.log(`Found ${results.android.screenshots.found.length} screenshots:\n`);

      const rows = results.android.screenshots.found.map((s) => [
        s.filename,
        `${s.width}x${s.height}`,
        s.issue || '✓',
      ]);
      console.log(formatTable(['File', 'Dimensions', 'Status'], rows));
      console.log('');

      if (results.android.screenshots.issues.length > 0) {
        console.log('⚠️  Issues:');
        results.android.screenshots.issues.forEach((i) => console.log(`  - ${i}`));
        console.log('');
      }
    }
  }

  console.log('## Required Sizes Reference\n');
  console.log('### iOS Screenshots');
  console.log('- 6.9" (iPhone 16 Pro Max): 1320x2868');
  console.log('- 6.7" (iPhone 15 Plus): 1290x2796');
  console.log('- 5.5" (iPhone 8 Plus): 1242x2208');
  console.log('- 12.9" iPad Pro: 2048x2732\n');

  console.log('### Android');
  console.log('- Icon: 512x512');
  console.log('- Feature Graphic: 1024x500');
  console.log('- Screenshots: min 320px, max 3840px per side\n');
}
