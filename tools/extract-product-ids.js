#!/usr/bin/env node

/**
 * Extract RevenueCat product IDs and entitlements from codebase
 * Usage: node tools/extract-product-ids.js [directory] [--json]
 */

import { execSync } from 'child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join, extname } from 'path';

const args = process.argv.slice(2);
const outputJSON = args.includes('--json');
const searchDir = args.find((a) => !a.startsWith('--')) || '.';

// Patterns to find product IDs
const PATTERNS = {
  // Direct string product IDs
  productId: /['"`](com\.[a-z0-9_]+\.[a-z0-9_.]+)['"`]/gi,

  // RevenueCat entitlement checks
  entitlement: /entitlements\.active\[['"`]([^'"`]+)['"`]\]/gi,

  // Offering identifiers
  offering: /offerings\.(?:all|current)\[['"`]([^'"`]+)['"`]\]/gi,

  // Package identifiers (RC standard)
  rcPackage: /\$rc_(monthly|annual|weekly|lifetime|six_month|three_month)/gi,

  // PurchasesPackage usage
  packageId: /package\.identifier\s*===?\s*['"`]([^'"`]+)['"`]/gi,

  // Product constants/enums
  productConst: /(?:PRODUCT_ID|ProductId|productId|SKU)\s*[:=]\s*['"`]([^'"`]+)['"`]/gi,
};

// File extensions to search
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.swift', '.kt', '.java'];

function findFiles(dir, files = []) {
  if (!existsSync(dir)) return files;

  const items = readdirSync(dir);
  for (const item of items) {
    // Skip common non-source directories
    if (['node_modules', '.git', 'build', 'dist', '.expo', 'ios/Pods', 'android/build'].includes(item)) {
      continue;
    }

    const fullPath = join(dir, item);
    try {
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        findFiles(fullPath, files);
      } else if (EXTENSIONS.includes(extname(fullPath).toLowerCase())) {
        files.push(fullPath);
      }
    } catch {
      // Skip inaccessible files
    }
  }
  return files;
}

function extractFromFile(filePath) {
  const content = readFileSync(filePath, 'utf-8');
  const findings = {
    productIds: new Set(),
    entitlements: new Set(),
    offerings: new Set(),
    packages: new Set(),
  };

  // Extract product IDs
  let match;
  while ((match = PATTERNS.productId.exec(content)) !== null) {
    findings.productIds.add(match[1]);
  }

  // Extract entitlements
  PATTERNS.entitlement.lastIndex = 0;
  while ((match = PATTERNS.entitlement.exec(content)) !== null) {
    findings.entitlements.add(match[1]);
  }

  // Extract offerings
  PATTERNS.offering.lastIndex = 0;
  while ((match = PATTERNS.offering.exec(content)) !== null) {
    findings.offerings.add(match[1]);
  }

  // Extract RC package types
  PATTERNS.rcPackage.lastIndex = 0;
  while ((match = PATTERNS.rcPackage.exec(content)) !== null) {
    findings.packages.add(`$rc_${match[1]}`);
  }

  // Extract package identifiers
  PATTERNS.packageId.lastIndex = 0;
  while ((match = PATTERNS.packageId.exec(content)) !== null) {
    findings.packages.add(match[1]);
  }

  // Extract product constants
  PATTERNS.productConst.lastIndex = 0;
  while ((match = PATTERNS.productConst.exec(content)) !== null) {
    findings.productIds.add(match[1]);
  }

  return findings;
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
console.error(`Searching in: ${searchDir}\n`);

const files = findFiles(searchDir);
console.error(`Found ${files.length} source files to scan.\n`);

const allFindings = {
  productIds: new Map(), // id -> [files]
  entitlements: new Map(),
  offerings: new Map(),
  packages: new Map(),
};

for (const file of files) {
  const findings = extractFromFile(file);

  for (const id of findings.productIds) {
    if (!allFindings.productIds.has(id)) allFindings.productIds.set(id, []);
    allFindings.productIds.get(id).push(file);
  }

  for (const id of findings.entitlements) {
    if (!allFindings.entitlements.has(id)) allFindings.entitlements.set(id, []);
    allFindings.entitlements.get(id).push(file);
  }

  for (const id of findings.offerings) {
    if (!allFindings.offerings.has(id)) allFindings.offerings.set(id, []);
    allFindings.offerings.get(id).push(file);
  }

  for (const id of findings.packages) {
    if (!allFindings.packages.has(id)) allFindings.packages.set(id, []);
    allFindings.packages.get(id).push(file);
  }
}

const results = {
  productIds: [...allFindings.productIds.entries()].map(([id, files]) => ({ id, files })),
  entitlements: [...allFindings.entitlements.entries()].map(([id, files]) => ({ id, files })),
  offerings: [...allFindings.offerings.entries()].map(([id, files]) => ({ id, files })),
  packages: [...allFindings.packages.entries()].map(([id, files]) => ({ id, files })),
};

if (outputJSON) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log('# RevenueCat Product ID Extraction Report\n');

  console.log('## Product IDs\n');
  console.log('Verify these exist in RevenueCat Dashboard → Products:\n');
  if (results.productIds.length === 0) {
    console.log('None found.\n');
  } else {
    const rows = results.productIds.map((p) => [p.id, p.files.length, p.files[0]]);
    console.log(formatTable(['Product ID', 'Uses', 'Example File'], rows));
    console.log('');
  }

  console.log('## Entitlements\n');
  console.log('Verify these exist in RevenueCat Dashboard → Entitlements:\n');
  if (results.entitlements.length === 0) {
    console.log('None found.\n');
  } else {
    const rows = results.entitlements.map((e) => [e.id, e.files.length, e.files[0]]);
    console.log(formatTable(['Entitlement', 'Uses', 'Example File'], rows));
    console.log('');
  }

  console.log('## Offerings\n');
  console.log('Verify these exist in RevenueCat Dashboard → Offerings:\n');
  if (results.offerings.length === 0) {
    console.log('None found (using default offering is fine).\n');
  } else {
    const rows = results.offerings.map((o) => [o.id, o.files.length, o.files[0]]);
    console.log(formatTable(['Offering', 'Uses', 'Example File'], rows));
    console.log('');
  }

  console.log('## Package Types\n');
  if (results.packages.length === 0) {
    console.log('None found.\n');
  } else {
    const rows = results.packages.map((p) => [p.id, p.files.length]);
    console.log(formatTable(['Package', 'Uses'], rows));
    console.log('');
  }

  console.log('## Next Steps\n');
  console.log('1. Cross-reference Product IDs with RevenueCat Dashboard');
  console.log('2. Cross-reference Product IDs with App Store Connect / Play Console');
  console.log('3. Verify entitlement names match exactly (case-sensitive)');
  console.log('4. Check offerings are configured with correct packages\n');
}
