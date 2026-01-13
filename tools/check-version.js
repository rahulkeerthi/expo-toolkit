#!/usr/bin/env node

/**
 * Check app version against released store versions
 * Usage: node tools/check-version.js [directory] [--json]
 *
 * This tool reads the current version from app.config.js and compares
 * against what's been released on App Store Connect and Play Console.
 *
 * Since we can't directly query the stores, this tool:
 * 1. Reads the current configured version
 * 2. Checks EAS build history for recent submissions
 * 3. Outputs a report for manual verification or browser-based checking
 */

import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

const args = process.argv.slice(2);
const outputJSON = args.includes('--json');
const projectDir = args.find((a) => !a.startsWith('--')) || '.';

/**
 * Read version from app.config.js or app.json
 */
async function getAppVersion(dir) {
  const configPath = join(dir, 'app.config.js');
  const jsonPath = join(dir, 'app.json');

  let config = null;

  // Try app.config.js first
  if (existsSync(configPath)) {
    try {
      // For dynamic configs, we need to evaluate them
      const configContent = readFileSync(configPath, 'utf-8');

      // Simple extraction for static configs
      const versionMatch = configContent.match(/version\s*[:=]\s*['"`]([^'"`]+)['"`]/);
      const iosBuildMatch = configContent.match(
        /buildNumber\s*[:=]\s*['"`]([^'"`]+)['"`]/
      );
      const androidVersionMatch = configContent.match(/versionCode\s*[:=]\s*(\d+)/);

      if (versionMatch) {
        config = {
          source: 'app.config.js',
          version: versionMatch[1],
          ios: {
            buildNumber: iosBuildMatch ? iosBuildMatch[1] : null,
          },
          android: {
            versionCode: androidVersionMatch ? parseInt(androidVersionMatch[1]) : null,
          },
        };
      }
    } catch (error) {
      // Fall through to app.json
    }
  }

  // Try app.json
  if (!config && existsSync(jsonPath)) {
    try {
      const jsonContent = JSON.parse(readFileSync(jsonPath, 'utf-8'));
      const expo = jsonContent.expo || jsonContent;

      config = {
        source: 'app.json',
        version: expo.version,
        ios: {
          buildNumber: expo.ios?.buildNumber || null,
        },
        android: {
          versionCode: expo.android?.versionCode || null,
        },
      };
    } catch (error) {
      // Failed to parse
    }
  }

  // Try running expo config for accurate values
  try {
    const output = execSync('npx expo config --json 2>/dev/null', {
      cwd: dir,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const expoConfig = JSON.parse(output);

    config = {
      source: 'expo config',
      version: expoConfig.version,
      ios: {
        bundleIdentifier: expoConfig.ios?.bundleIdentifier,
        buildNumber: expoConfig.ios?.buildNumber || '1',
      },
      android: {
        package: expoConfig.android?.package,
        versionCode: expoConfig.android?.versionCode || 1,
      },
    };
  } catch {
    // Use what we extracted
  }

  return config;
}

/**
 * Check eas.json for autoIncrement settings
 */
function checkAutoIncrement(dir) {
  const easPath = join(dir, 'eas.json');

  if (!existsSync(easPath)) {
    return { found: false };
  }

  try {
    const eas = JSON.parse(readFileSync(easPath, 'utf-8'));
    const result = { found: true, profiles: {} };

    for (const [name, profile] of Object.entries(eas.build || {})) {
      if (profile.autoIncrement) {
        result.profiles[name] = {
          autoIncrement: profile.autoIncrement,
        };
      }
    }

    return result;
  } catch {
    return { found: false, error: 'Failed to parse eas.json' };
  }
}

/**
 * Get recent EAS builds to understand what's been submitted
 */
function getRecentBuilds() {
  try {
    const output = execSync('eas build:list --limit 10 --json 2>/dev/null', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const builds = JSON.parse(output);
    return {
      available: true,
      builds: builds.map((b) => ({
        platform: b.platform,
        profile: b.profile,
        version: b.appVersion,
        buildNumber: b.appBuildVersion,
        status: b.status,
        createdAt: b.createdAt,
        submittedToStore: b.submissions?.length > 0,
      })),
    };
  } catch {
    return { available: false };
  }
}

/**
 * Determine if version needs bumping
 */
function analyzeVersion(config, builds, autoIncrement) {
  const result = {
    currentVersion: config?.version || 'unknown',
    ios: {
      needsBump: false,
      reason: null,
      lastReleased: null,
    },
    android: {
      needsBump: false,
      reason: null,
      lastReleased: null,
    },
  };

  if (!config) {
    result.error = 'Could not read app configuration';
    return result;
  }

  // Check if this is first version (1.0.0 or 1.0)
  const isFirstVersion =
    config.version === '1.0.0' ||
    config.version === '1.0' ||
    config.version === '0.0.1' ||
    config.version === '0.1.0';

  if (isFirstVersion) {
    result.ios.reason = 'First version - no bump needed';
    result.android.reason = 'First version - no bump needed';
    return result;
  }

  // Check builds for submitted versions
  if (builds.available && builds.builds.length > 0) {
    // Find last submitted iOS build
    const lastIOSSubmitted = builds.builds.find(
      (b) => b.platform === 'IOS' && b.submittedToStore && b.status === 'FINISHED'
    );

    if (lastIOSSubmitted) {
      result.ios.lastReleased = lastIOSSubmitted.version;
      if (lastIOSSubmitted.version === config.version) {
        // Check if autoIncrement handles build number
        const hasAutoIncrement = Object.values(autoIncrement.profiles || {}).some(
          (p) => p.autoIncrement
        );
        if (!hasAutoIncrement) {
          result.ios.needsBump = true;
          result.ios.reason = `Version ${config.version} already submitted. Bump version or enable autoIncrement.`;
        } else {
          result.ios.reason = `Version ${config.version} submitted, but autoIncrement will handle build number.`;
        }
      }
    }

    // Find last submitted Android build
    const lastAndroidSubmitted = builds.builds.find(
      (b) => b.platform === 'ANDROID' && b.submittedToStore && b.status === 'FINISHED'
    );

    if (lastAndroidSubmitted) {
      result.android.lastReleased = lastAndroidSubmitted.version;
      if (lastAndroidSubmitted.version === config.version) {
        const hasAutoIncrement = Object.values(autoIncrement.profiles || {}).some(
          (p) => p.autoIncrement
        );
        if (!hasAutoIncrement) {
          result.android.needsBump = true;
          result.android.reason = `Version ${config.version} already submitted. Bump version or enable autoIncrement.`;
        } else {
          result.android.reason = `Version ${config.version} submitted, but autoIncrement will handle versionCode.`;
        }
      }
    }
  } else {
    result.ios.reason = 'Could not check EAS build history. Verify manually.';
    result.android.reason = 'Could not check EAS build history. Verify manually.';
  }

  return result;
}

// Main
async function main() {
  const config = await getAppVersion(projectDir);
  const autoIncrement = checkAutoIncrement(projectDir);
  const builds = getRecentBuilds();
  const analysis = analyzeVersion(config, builds, autoIncrement);

  const results = {
    config,
    autoIncrement,
    recentBuilds: builds,
    analysis,
    storeUrls: {
      appStoreConnect: 'https://appstoreconnect.apple.com',
      playConsole: 'https://play.google.com/console',
    },
  };

  if (outputJSON) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    console.log('# Version Check Report\n');

    if (!config) {
      console.log('❌ Could not read app configuration.\n');
      console.log('Ensure app.config.js or app.json exists in project root.\n');
      process.exit(1);
    }

    console.log('## Current Configuration\n');
    console.log(`- **Source:** ${config.source}`);
    console.log(`- **Version:** ${config.version}`);
    if (config.ios?.bundleIdentifier) {
      console.log(`- **iOS Bundle ID:** ${config.ios.bundleIdentifier}`);
    }
    if (config.ios?.buildNumber) {
      console.log(`- **iOS Build Number:** ${config.ios.buildNumber}`);
    }
    if (config.android?.package) {
      console.log(`- **Android Package:** ${config.android.package}`);
    }
    if (config.android?.versionCode) {
      console.log(`- **Android Version Code:** ${config.android.versionCode}`);
    }
    console.log('');

    console.log('## Auto-Increment Settings\n');
    if (autoIncrement.found && Object.keys(autoIncrement.profiles).length > 0) {
      for (const [profile, settings] of Object.entries(autoIncrement.profiles)) {
        console.log(`- **${profile}:** autoIncrement = ${settings.autoIncrement}`);
      }
    } else {
      console.log('⚠️  No autoIncrement configured in eas.json');
      console.log('   Consider adding `"autoIncrement": true` to production profile.\n');
    }
    console.log('');

    console.log('## Recent EAS Builds\n');
    if (builds.available && builds.builds.length > 0) {
      console.log('| Platform | Version | Build | Profile | Submitted | Status |');
      console.log('|----------|---------|-------|---------|-----------|--------|');
      for (const b of builds.builds.slice(0, 5)) {
        console.log(
          `| ${b.platform} | ${b.version} | ${b.buildNumber} | ${b.profile} | ${b.submittedToStore ? '✓' : '-'} | ${b.status} |`
        );
      }
    } else {
      console.log('Could not retrieve EAS build history.');
      console.log('Run `eas build:list` to check manually.\n');
    }
    console.log('');

    console.log('## Version Analysis\n');

    const iosIcon = analysis.ios.needsBump ? '❌' : '✓';
    const androidIcon = analysis.android.needsBump ? '❌' : '✓';

    console.log(`### iOS ${iosIcon}\n`);
    if (analysis.ios.lastReleased) {
      console.log(`- Last released: ${analysis.ios.lastReleased}`);
    }
    console.log(`- Current: ${analysis.currentVersion}`);
    if (analysis.ios.reason) {
      console.log(`- ${analysis.ios.reason}`);
    }
    if (analysis.ios.needsBump) {
      console.log('\n**Action required:** Bump version in app.config.js before building.');
    }
    console.log('');

    console.log(`### Android ${androidIcon}\n`);
    if (analysis.android.lastReleased) {
      console.log(`- Last released: ${analysis.android.lastReleased}`);
    }
    console.log(`- Current: ${analysis.currentVersion}`);
    if (analysis.android.reason) {
      console.log(`- ${analysis.android.reason}`);
    }
    if (analysis.android.needsBump) {
      console.log('\n**Action required:** Bump version in app.config.js before building.');
    }
    console.log('');

    console.log('## Manual Verification\n');
    console.log('To verify currently live versions, check:\n');
    console.log('- **App Store Connect:** https://appstoreconnect.apple.com');
    console.log('  → Apps → Your App → App Store → Current Version\n');
    console.log('- **Play Console:** https://play.google.com/console');
    console.log('  → Your App → Release → Production → Latest release\n');

    if (analysis.ios.needsBump || analysis.android.needsBump) {
      console.log('## How to Bump Version\n');
      console.log('In app.config.js or app.json:\n');
      console.log('```javascript');
      console.log('export default {');
      console.log(`  version: "${bumpVersion(analysis.currentVersion)}", // was ${analysis.currentVersion}`);
      console.log('  // ...');
      console.log('};');
      console.log('```\n');
    }
  }
}

function bumpVersion(version) {
  const parts = version.split('.');
  if (parts.length === 3) {
    parts[2] = String(parseInt(parts[2]) + 1);
  } else if (parts.length === 2) {
    parts[1] = String(parseInt(parts[1]) + 1);
  }
  return parts.join('.');
}

main().catch(console.error);
