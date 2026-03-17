#!/usr/bin/env node
'use strict';

const https = require('https');
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { program } = require('commander');
const { SingleBar, Presets } = require('cli-progress');

const API_BASE = 'https://www.swisstransfer.com/api';

// Headers required by the SwissTransfer API (mirrors the Rust implementation)
const DEFAULT_HEADERS = {
  'User-Agent': 'swisstransfer-webext/1.0',
  'Cookie': 'webext=1',
  'Referer': 'swish/1.0.2',
};

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

/**
 * Perform an HTTPS GET request with automatic redirect following.
 * Returns { statusCode, headers, body }.
 */
function httpGet(url, extraHeaders = {}, maxRedirects = 10) {
  return new Promise((resolve, reject) => {
    if (maxRedirects < 0) {
      return reject(new Error('Too many redirects'));
    }

    const parsed = new URL(url);
    const mod = parsed.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsed.hostname,
      port: parsed.port || undefined,
      path: parsed.pathname + parsed.search,
      headers: { ...DEFAULT_HEADERS, ...extraHeaders },
    };

    mod
      .get(options, (res) => {
        if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 307 || res.statusCode === 308) {
          res.resume(); // consume response body so socket can be reused
          return httpGet(res.headers.location, extraHeaders, maxRedirects - 1)
            .then(resolve)
            .catch(reject);
        }

        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

/**
 * Perform an HTTPS POST with a JSON body.
 * Returns { statusCode, body }.
 */
function httpPost(url, payload, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const bodyStr = JSON.stringify(payload);
    const bodyBuf = Buffer.from(bodyStr, 'utf8');

    const options = {
      method: 'POST',
      hostname: parsed.hostname,
      port: parsed.port || undefined,
      path: parsed.pathname + parsed.search,
      headers: {
        ...DEFAULT_HEADERS,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Content-Length': bodyBuf.length,
        ...extraHeaders,
      },
    };

    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    });

    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// SwissTransfer API
// ---------------------------------------------------------------------------

/**
 * Extract the transfer ID from a full URL or return the value as-is if it
 * already looks like a plain transfer ID.
 */
function extractTransferId(input) {
  // Handles: https://www.swisstransfer.com/d/abc-123
  if (input.startsWith('http://') || input.startsWith('https://')) {
    const parts = input.replace(/\/$/, '').split('/');
    return parts[parts.length - 1];
  }
  return input;
}

/**
 * Fetch the transfer metadata from the SwissTransfer API.
 */
async function fetchTransferInfo(transferId, password) {
  const url = `${API_BASE}/links/${transferId}`;
  const extraHeaders = password
    ? { Authorization: Buffer.from(password).toString('base64') }
    : {};

  const res = await httpGet(url, extraHeaders);

  if (res.statusCode !== 200) {
    throw new Error(`Failed to fetch transfer info (HTTP ${res.statusCode})`);
  }

  let data;
  try {
    data = JSON.parse(res.body);
  } catch {
    throw new Error('Invalid JSON returned by the SwissTransfer API');
  }

  const message = data?.data?.message;
  if (message === 'Transfer need a password') {
    throw new Error('This transfer is password-protected. Use --password/-p to supply it.');
  }
  if (message === 'The password is wrong') {
    throw new Error('Incorrect password.');
  }
  if (message === 'All file are not finish to virus check') {
    throw new Error('Files are still being scanned for viruses. Please try again in a moment.');
  }

  return data.data;
}

/**
 * Generate a download token for a password-protected file.
 */
async function generateDownloadToken(password, containerUUID, fileUUID) {
  const res = await httpPost(`${API_BASE}/generateDownloadToken`, {
    password,
    containerUUID,
    fileUUID,
  });

  // The API returns the token as a JSON-encoded string (i.e. a quoted string)
  try {
    return JSON.parse(res.body);
  } catch {
    return res.body.trim();
  }
}

// ---------------------------------------------------------------------------
// File download with resume support
// ---------------------------------------------------------------------------

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * Download a single file with resume support.
 *
 * Resume logic:
 *  - File complete (size >= expected) → skip.
 *  - File partially present          → send Range header, append to file.
 *  - File absent                     → full download.
 *
 * @param {string}  url          Direct download URL
 * @param {string}  destPath     Absolute path on disk
 * @param {number}  expectedSize Expected file size in bytes (from API metadata)
 * @param {boolean} canResume    Whether to attempt resume (true by default)
 */
async function downloadFile(url, destPath, expectedSize, canResume = true) {
  // ------------------------------------------------------------------
  // Check what we already have on disk
  // ------------------------------------------------------------------
  let existingSize = 0;
  try {
    const stat = await fsp.stat(destPath);
    existingSize = stat.size;
  } catch {
    existingSize = 0;
  }

  if (existingSize >= expectedSize) {
    console.log(`  ✓ Already complete (${formatBytes(expectedSize)}), skipping.`);
    return { skipped: true };
  }

  const isResuming = canResume && existingSize > 0;

  if (isResuming) {
    console.log(
      `  ↺ Resuming from ${formatBytes(existingSize)} / ${formatBytes(expectedSize)}`,
    );
  }

  // ------------------------------------------------------------------
  // Perform the download
  // ------------------------------------------------------------------
  const extraHeaders = isResuming ? { Range: `bytes=${existingSize}-` } : {};

  return new Promise((resolve, reject) => {
    const startRequest = (currentUrl, redirectsLeft = 10) => {
      if (redirectsLeft < 0) {
        return reject(new Error('Too many redirects during download'));
      }

      const parsed = new URL(currentUrl);
      const mod = parsed.protocol === 'https:' ? https : http;

      const options = {
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        headers: { ...DEFAULT_HEADERS, ...extraHeaders },
      };

      mod
        .get(options, (res) => {
          // Follow redirects
          if ([301, 302, 307, 308].includes(res.statusCode)) {
            res.resume();
            return startRequest(res.headers.location, redirectsLeft - 1);
          }

          if (res.statusCode === 500) {
            res.resume();
            return reject(new Error('Download limit exceeded for this transfer (HTTP 500).'));
          }

          if (res.statusCode !== 200 && res.statusCode !== 206) {
            res.resume();
            return reject(new Error(`Unexpected HTTP status: ${res.statusCode}`));
          }

          // If the server returned 200 instead of 206 for our Range request,
          // it doesn't support range requests — restart from byte 0.
          const actualStart =
            res.statusCode === 206 ? existingSize : 0;

          const contentLength = parseInt(res.headers['content-length'] ?? '0', 10);
          // Total size of the file (already written + incoming)
          const totalSize =
            res.statusCode === 206
              ? actualStart + contentLength
              : contentLength || expectedSize;

          // Open file for writing: append if resuming & server honours Range,
          // otherwise overwrite from the beginning.
          const flags = res.statusCode === 206 ? 'a' : 'w';
          const fileStream = fs.createWriteStream(destPath, { flags });

          // Progress bar
          const bar = new SingleBar(
            {
              format: `  {bar} {percentage}% | {value} / {total} | {speed}`,
              barCompleteChar: '█',
              barIncompleteChar: '░',
              hideCursor: true,
              formatValue: (v) => formatBytes(v),
            },
            Presets.shades_classic,
          );

          bar.start(totalSize, actualStart, { speed: '…' });

          let received = actualStart;
          const downloadStart = Date.now();

          res.on('data', (chunk) => {
            received += chunk.length;
            const elapsed = (Date.now() - downloadStart) / 1000 || 0.001;
            const speed = formatBytes(Math.round((received - actualStart) / elapsed)) + '/s';
            bar.update(received, { speed });
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            bar.stop();
            resolve({ skipped: false });
          });

          fileStream.on('error', (err) => {
            bar.stop();
            reject(err);
          });

          res.on('error', (err) => {
            bar.stop();
            reject(err);
          });
        })
        .on('error', reject);
    };

    startRequest(url);
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  program
    .name('swish-dl')
    .description('Download files from SwissTransfer with resume support')
    .argument(
      '<url>',
      'SwissTransfer URL or transfer ID (e.g. https://www.swisstransfer.com/d/abc123 or just abc123)',
    )
    .option('-o, --output <dir>', 'Directory to save files into', '.')
    .option('-p, --password <pass>', 'Password for protected transfers')
    .option('--no-resume', 'Disable resume — always restart downloads from scratch')
    .parse();

  const [input] = program.args;
  const opts = program.opts();

  const transferId = extractTransferId(input);

  console.log(`Fetching transfer info for: ${transferId}\n`);

  let transferData;
  try {
    transferData = await fetchTransferInfo(transferId, opts.password ?? null);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  const { downloadHost, linkUUID, container } = transferData;
  const containerUUID = container.UUID;
  const files = container.files;

  console.log(`Found ${files.length} file(s) in container ${containerUUID}`);
  console.log(`Output directory: ${path.resolve(opts.output)}\n`);

  await fsp.mkdir(opts.output, { recursive: true });

  let countDownloaded = 0;
  let countSkipped = 0;
  let countFailed = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileName = file.fileName;
    const fileSize = file.fileSizeInBytes;
    const fileUUID = file.UUID;

    console.log(
      `\n[${i + 1}/${files.length}] ${fileName}  (${formatBytes(fileSize)})`,
    );

    const destPath = path.join(opts.output, fileName);

    // Build the download URL (password-protected transfers need a token per file)
    let downloadUrl;
    if (opts.password) {
      try {
        const token = await generateDownloadToken(opts.password, containerUUID, fileUUID);
        downloadUrl = `https://${downloadHost}/api/download/${linkUUID}/${fileUUID}?token=${encodeURIComponent(token)}`;
      } catch (err) {
        console.error(`  ✗ Could not obtain download token: ${err.message}`);
        countFailed++;
        continue;
      }
    } else {
      downloadUrl = `https://${downloadHost}/api/download/${linkUUID}/${fileUUID}`;
    }

    try {
      const result = await downloadFile(downloadUrl, destPath, fileSize, opts.resume !== false);
      if (result.skipped) {
        countSkipped++;
      } else {
        console.log(`  ✓ Done`);
        countDownloaded++;
      }
    } catch (err) {
      console.error(`  ✗ Failed: ${err.message}`);
      countFailed++;
    }
  }

  console.log(
    `\n─────────────────────────────────────────\n` +
    `Downloaded : ${countDownloaded}\n` +
    `Skipped    : ${countSkipped}\n` +
    `Failed     : ${countFailed}\n`,
  );

  if (countFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`Fatal: ${err.message}`);
  process.exit(1);
});
