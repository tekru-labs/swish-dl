# swish-dl

> Part of [Tekru Labs](https://github.com/tekru-labs) — open-source tools by [Tekru](https://tekru.net).

A Node.js CLI tool to download files from [SwissTransfer](https://www.swisstransfer.com) with **resume support**.

`swish-dl` checks what is already on disk before starting. Interrupted downloads pick up where they left off instead of restarting from scratch.

**Status:** `beta` — usable, still evolving.

---

## Features

- Resume interrupted downloads automatically (`Range` request)
- Skip files that are already fully downloaded
- Password-protected transfer support
- Live progress bar with speed indicator per file
- Works with full SwissTransfer URLs or bare transfer IDs
- Zero native dependencies — pure Node.js built-ins + two small packages

---

## Requirements

- Node.js ≥ 18

---

## Installation

### Run directly with `npx` (no install needed)

```bash
npx swish-dl https://www.swisstransfer.com/d/abc-123
```

### Install globally

```bash
npm install -g swish-dl
```

### Clone & use locally

```bash
git clone https://github.com/tekru-labs/swish-dl.git
cd swish-dl
npm install
node index.js --help
```

---

## Usage

```
swish-dl [options] <url>

Arguments:
  url                    SwissTransfer URL or transfer ID
                         e.g. https://www.swisstransfer.com/d/abc-123
                         or just: abc-123

Options:
  -o, --output <dir>     Directory to save files into (default: ".")
  -p, --password <pass>  Password for protected transfers
  --no-resume            Disable resume — always restart downloads from scratch
  -h, --help             Display help
```

### Examples

```bash
# Download all files in a transfer into the current directory
swish-dl https://www.swisstransfer.com/d/abc-123

# Save into a specific folder (created if it doesn't exist)
swish-dl https://www.swisstransfer.com/d/abc-123 -o ~/Downloads/photos

# Password-protected transfer
swish-dl https://www.swisstransfer.com/d/abc-123 -p mypassword

# Force full re-download (skip resume)
swish-dl https://www.swisstransfer.com/d/abc-123 --no-resume
```

---

## How resume works

| File state on disk | Action |
|---|---|
| Size ≥ expected size | **Skipped** — already complete |
| Partial file present | **Resumed** — sends `Range: bytes=N-`, appends to file |
| Server ignores `Range` (returns 200) | Restarted from byte 0 automatically |
| File absent | Normal full download |

---

## Acknowledgements

Protocol and API details were sourced from the open-source [Swish](https://github.com/Blutsh/Swish) Rust CLI by [@Blutsh](https://github.com/Blutsh).

---

## Disclaimer

**SwissTransfer** is a file-transfer service and registered brand owned by [Infomaniak Network SA](https://www.infomaniak.com). This project is an independent, community-maintained tool and is **not affiliated with, endorsed by, or sponsored by Infomaniak** in any way.

`swish-dl` is provided free of charge, for non-commercial use only, to help users interact with the SwissTransfer platform more conveniently. All trademarks, service marks, and brand names mentioned belong to their respective owners.

If you are from Infomaniak and have any concerns, please [open an issue](https://github.com/tekru-labs/swish-dl/issues) and we will address them promptly.

---

## License

[MIT](LICENSE)

---

<p align="center">
  Made with ❤️ by <a href="https://tekru.net">Tekru</a> &nbsp;·&nbsp;
  <a href="https://github.com/tekru-labs">Tekru Labs</a>
</p>
